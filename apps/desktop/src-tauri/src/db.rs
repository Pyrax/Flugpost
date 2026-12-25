//! SQLite for the engine. It runs outside of the window, so a slow query never holds up scrolling.

use rusqlite::{Connection, params_from_iter, types::Value as Sql, types::ValueRef};
use serde::Deserialize;
use serde_json::{Map, Number, Value};
use std::{
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicUsize, Ordering::Relaxed},
    },
    time::{Duration, SystemTime},
};
use tauri::State;

/// Opens with the first question. If that fails, the window can say why, and the next question tries it again.
pub struct Db {
    path: PathBuf,
    connection: Mutex<Option<Open>>,
    may_be_alone: bool,
}

struct Open {
    connection: Connection,
    /// Nobody else can open the database at the same time.
    is_alone: bool,
    /// How often one was moved aside before this one was opened.
    moves: usize,
}

/// The work in the background of Android has a connection of its own, which would go on with the file that was moved.
static MOVES: AtomicUsize = AtomicUsize::new(0);

#[derive(Deserialize)]
pub struct Statement {
    sql: String,
    #[serde(default)]
    params: Vec<Value>,
}

type Answer<T> = Result<T, String>;
type Rows = Vec<Map<String, Value>>;

impl Db {
    pub fn new(path: &Path) -> Self {
        Self {
            path: path.into(),
            connection: Mutex::new(None),
            may_be_alone: true,
        }
    }

    /// For a second connection, which never keeps the first one out.
    #[cfg(any(target_os = "android", test))]
    pub fn beside(path: &Path) -> Self {
        Self {
            may_be_alone: false,
            ..Self::new(path)
        }
    }

    /// Several connections share a small file, and a full disk has no room for it. One that is alone needs none, so
    /// people can still read then.
    fn open(&self) -> rusqlite::Result<Open> {
        let moves = MOVES.load(Relaxed);
        self.connect("")
            .map(|connection| (connection, false))
            .or_else(|problem| {
                if !self.may_be_alone {
                    return Err(problem);
                }
                self.connect("PRAGMA locking_mode = EXCLUSIVE; ")
                    .map(|connection| (connection, true))
                    .map_err(|_| problem)
            })
            .map(|(connection, is_alone)| Open {
                connection,
                is_alone,
                moves,
            })
    }

    fn connect(&self, first: &str) -> rusqlite::Result<Connection> {
        let connection = Connection::open(&self.path)?;
        // After a large change, the file beside the database would keep its size for good without a limit.
        connection.execute_batch(&format!(
            "{first}PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; \
             PRAGMA journal_size_limit = 4000000"
        ))?;
        connection.set_prepared_statement_cache_capacity(200);
        Ok(connection)
    }

    /// A panic in another command left the connection as it was, so it can still be used.
    fn kept(&self) -> MutexGuard<'_, Option<Open>> {
        self.connection
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn with<T>(
        &self,
        work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
    ) -> rusqlite::Result<T> {
        let mut kept = self.kept();
        // Only the first connection moves a database, and closes it for that.
        let is_behind = |open: &Open| !self.may_be_alone && open.moves != MOVES.load(Relaxed);
        if kept.as_ref().is_some_and(is_behind) {
            *kept = None;
        }
        let open = match &mut *kept {
            Some(open) => open,
            empty => empty.insert(self.open()?),
        };
        let answer = work(&mut open.connection);
        // One that is alone keeps the work in the background out, and a window that nobody sees asks nothing for hours.
        // So the next question looks anew whether the disk has room.
        if open.is_alone {
            *kept = None;
        }
        answer
    }

    /// Where a damaged database goes. They are never deleted one by one, so there is no gap between the numbers.
    fn place(&self, number: usize) -> PathBuf {
        self.path
            .with_file_name(format!("flugpost-damaged-{number}.db"))
    }

    fn places(&self) -> usize {
        (1..)
            .take_while(|&number| self.place(number).exists())
            .count()
    }

    /// Moves a damaged database out of the way and says where it is. The next question begins a new one.
    fn move_aside(&self) -> io::Result<PathBuf> {
        let mut kept = self.kept();
        *kept = None;
        let count = self.places();
        // The app ended in the moment after it was moved.
        if count > 0 && !self.path.exists() {
            return Ok(self.place(count));
        }
        let goal = self.place(count + 1);
        // What was stored last may only be in the first of these. The database itself goes last, so that all of them
        // arrive when this is done again.
        for end in ["-wal", "-shm"] {
            let _ = fs::rename(named(&self.path, end), named(&goal, end));
        }
        fs::rename(&self.path, &goal)?;
        MOVES.fetch_add(1, Relaxed);
        // It keeps the date of its last change otherwise, and nobody would know when it may go.
        let _ = fs::File::options()
            .write(true)
            .open(&goal)
            .and_then(|file| file.set_modified(SystemTime::now()));
        Ok(goal)
    }

    /// Without room for a new database, the damaged one comes back to its place, because most of it can still be read.
    /// Says how large it is.
    fn move_back(&self) -> io::Result<u64> {
        let mut kept = self.kept();
        *kept = None;
        let from = self.place(self.places());
        let size = |end| fs::metadata(named(&from, end)).map(|file| file.len());
        let all = size("")? + size("-wal").unwrap_or(0);
        for end in ["-wal", "-shm", ""] {
            let _ = fs::remove_file(named(&self.path, end));
        }
        for end in ["-wal", "-shm"] {
            let _ = fs::rename(named(&from, end), named(&self.path, end));
        }
        fs::rename(&from, &self.path)?;
        MOVES.fetch_add(1, Relaxed);
        Ok(all)
    }

    /// Deletes what the rescues have left, a while after the last one.
    fn clear(&self, after: Duration) -> io::Result<()> {
        let places: Vec<_> = (1..=self.places())
            .map(|number| self.place(number))
            .collect();
        for place in &places {
            // A clock that was wrong then says nothing.
            if fs::metadata(place)?
                .modified()?
                .elapsed()
                .unwrap_or_default()
                < after
            {
                return Ok(());
            }
        }
        for place in places.iter().rev() {
            for end in ["-wal", "-shm", ""] {
                let _ = fs::remove_file(named(place, end));
            }
        }
        Ok(())
    }

    /// Answers several queries together. One that is wrong, such as a search with a mistake, leaves the others alone.
    pub fn read(&self, queries: Vec<Statement>) -> Vec<Answer<Rows>> {
        queries
            .into_iter()
            .map(|Statement { sql, params }| {
                self.all(&sql, params).map_err(|error| error.to_string())
            })
            .collect()
    }

    fn all(&self, sql: &str, params: Vec<Value>) -> rusqlite::Result<Rows> {
        self.with(|connection| {
            let mut statement = connection.prepare_cached(sql)?;
            let names: Vec<String> = statement.column_names().map(Into::into).collect();
            let mut rows = statement.query(params_from_iter(params.into_iter().map(to_sql)))?;
            let mut found = Vec::new();
            while let Some(row) = rows.next()? {
                let mut entry = Map::with_capacity(names.len());
                for (index, name) in names.iter().enumerate() {
                    entry.insert(name.clone(), to_json(row.get_ref(index)?));
                }
                found.push(entry);
            }
            Ok(found)
        })
    }

    pub fn batch(&self, statements: Vec<Statement>) -> rusqlite::Result<()> {
        self.with(|connection| {
            let transaction = connection.transaction()?;
            for Statement { sql, params } in statements {
                let mut statement = transaction.prepare_cached(&sql)?;
                let mut rows = statement.query(params_from_iter(params.into_iter().map(to_sql)))?;
                while rows.next()?.is_some() {}
            }
            transaction.commit()
        })
    }
}

/// SQLite puts such an end behind the whole name.
fn named(path: &Path, end: &str) -> PathBuf {
    let mut name = OsString::from(path);
    name.push(end);
    name.into()
}

fn to_sql(value: Value) -> Sql {
    match value {
        Value::Null => Sql::Null,
        Value::Bool(yes) => Sql::Integer(yes.into()),
        Value::Number(number) => match number.as_i64() {
            Some(whole) => Sql::Integer(whole),
            None => Sql::Real(number.as_f64().unwrap_or_default()),
        },
        Value::String(text) => Sql::Text(text),
        other => Sql::Text(other.to_string()),
    }
}

fn to_json(value: ValueRef<'_>) -> Value {
    match value {
        ValueRef::Integer(whole) => whole.into(),
        ValueRef::Real(real) => Number::from_f64(real).map_or(Value::Null, Value::Number),
        ValueRef::Text(text) => String::from_utf8_lossy(text).into(),
        ValueRef::Null | ValueRef::Blob(_) => Value::Null,
    }
}

#[tauri::command(async)]
pub fn db_read(db: State<'_, Db>, queries: Vec<Statement>) -> Vec<Answer<Rows>> {
    db.read(queries)
}

#[tauri::command(async)]
pub fn db_batch(db: State<'_, Db>, statements: Vec<Statement>) -> Answer<()> {
    db.batch(statements).map_err(|error| error.to_string())
}

/// Only for a person who has asked for it, see rescue.ts.
#[tauri::command(async)]
pub fn db_aside(db: State<'_, Db>) -> Answer<PathBuf> {
    db.move_aside().map_err(|error| error.to_string())
}

/// Undoes the command above when the disk is too full for it.
#[tauri::command(async)]
pub fn db_back(db: State<'_, Db>) -> Answer<u64> {
    db.move_back().map_err(|error| error.to_string())
}

/// Whoever misses something after a rescue finds the damaged file for a month.
#[tauri::command(async)]
pub fn db_clear(db: State<'_, Db>) -> Answer<()> {
    db.clear(Duration::from_secs(30 * 86_400))
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_values_and_rolls_back_as_one() {
        let db = Db::new(Path::new(":memory:"));
        let run = |sql: &str, params| Statement {
            sql: sql.into(),
            params,
        };
        db.batch(vec![
            run("CREATE TABLE a (n INTEGER, r REAL, t TEXT UNIQUE)", vec![]),
            run(
                "INSERT INTO a VALUES (?, ?, ?)",
                vec![json!(1_798_056_783_981_i64), json!(0.5), json!("ä")],
            ),
        ])
        .unwrap();
        let broken = vec![
            run("INSERT INTO a VALUES (2, 2, 'b')", vec![]),
            run("INSERT INTO a VALUES (3, 3, 'b')", vec![]),
        ];
        assert!(db.batch(broken).is_err());
        let rows = db.all("SELECT *, NULL AS empty FROM a", vec![]).unwrap();
        assert_eq!(
            json!(rows),
            json!([{ "n": 1_798_056_783_981_i64, "r": 0.5, "t": "ä", "empty": null }])
        );
    }

    #[test]
    fn moves_a_damaged_database_aside_and_begins_a_new_one() {
        let folder = std::env::temp_dir().join(format!("flugpost-aside-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("flugpost.db");
        let (db, second) = (Db::new(&path), Db::beside(&path));
        let run = |sql: &str| {
            vec![Statement {
                sql: sql.into(),
                params: vec![],
            }]
        };
        db.batch(run("CREATE TABLE a (n INTEGER)")).unwrap();
        second.batch(run("INSERT INTO a VALUES (1)")).unwrap();
        let goal = db.move_aside().unwrap();
        assert_eq!(goal, folder.join("flugpost-damaged-1.db"));
        // Again, as if the app had ended before it knew.
        assert_eq!(db.move_aside().unwrap(), goal);
        second.batch(run("CREATE TABLE b (n INTEGER)")).unwrap();
        assert!(db.all("SELECT * FROM b", vec![]).unwrap().is_empty());
        let next = folder.join("flugpost-damaged-2.db");
        assert_eq!(db.move_aside().unwrap(), next);
        let old = Db::new(&goal);
        assert_eq!(old.all("SELECT * FROM a", vec![]).unwrap().len(), 1);
        drop(old);

        // The disk had no room for the new one.
        db.batch(run("CREATE TABLE half (n INTEGER)")).unwrap();
        assert!(db.move_back().unwrap() > 0);
        assert!(!next.exists() && goal.exists());
        assert!(second.all("SELECT * FROM half", vec![]).is_err());
        assert!(second.all("SELECT * FROM b", vec![]).unwrap().is_empty());

        db.clear(Duration::from_secs(60)).unwrap();
        assert!(goal.exists());
        db.clear(Duration::ZERO).unwrap();
        assert!(!goal.exists());
        // There is nothing left to bring back, and the database stays.
        assert!(db.move_back().is_err());
        assert!(db.all("SELECT * FROM b", vec![]).unwrap().is_empty());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn is_never_alone_for_longer_than_a_question() {
        let folder = std::env::temp_dir().join(format!("flugpost-alone-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("flugpost.db");
        let (db, second) = (Db::new(&path), Db::beside(&path));
        let run = |sql: &str| {
            vec![Statement {
                sql: sql.into(),
                params: vec![],
            }]
        };
        db.batch(run("CREATE TABLE a (n INTEGER)")).unwrap();
        *db.kept() = None;
        *db.kept() = Some(Open {
            connection: db.connect("PRAGMA locking_mode = EXCLUSIVE; ").unwrap(),
            is_alone: true,
            moves: MOVES.load(Relaxed),
        });
        assert!(db.all("SELECT * FROM a", vec![]).unwrap().is_empty());
        second.batch(run("INSERT INTO a VALUES (1)")).unwrap();
        assert_eq!(db.all("SELECT * FROM a", vec![]).unwrap().len(), 1);
        drop((db, second));
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn has_the_full_text_search_the_engine_needs() {
        let db = Db::new(Path::new(":memory:"));
        db.all(
            "CREATE VIRTUAL TABLE f USING fts5 (a, content='', contentless_delete=1)",
            vec![],
        )
        .unwrap();
    }
}
