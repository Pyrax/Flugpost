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

    /// Whether the disk takes the small file again.
    fn has_room(&self) -> bool {
        let probe = named(&self.path, ".room");
        let fits = fs::write(&probe, [1; 1 << 16]).is_ok();
        let _ = fs::remove_file(probe);
        fits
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
        match &mut *kept {
            Some(open) => work(&mut open.connection),
            empty => work(&mut empty.insert(self.open()?).connection),
        }
    }

    /// Moves a damaged database out of the way and says where it is. The next question begins a new one.
    fn move_aside(&self) -> io::Result<PathBuf> {
        let mut kept = self.kept();
        *kept = None;
        let place = |number: usize| {
            self.path
                .with_file_name(format!("flugpost-damaged-{number}.db"))
        };
        let mut number = 1;
        while place(number).exists() {
            number += 1;
        }
        // The app ended in the moment after it was moved.
        if number > 1 && !self.path.exists() {
            return Ok(place(number - 1));
        }
        let goal = place(number);
        // What was stored last may only be in the first of these. The database itself goes last, so that all of them
        // arrive when this is done again.
        for end in ["-wal", "-shm"] {
            let _ = fs::rename(named(&self.path, end), named(&goal, end));
        }
        fs::rename(&self.path, &goal)?;
        MOVES.fetch_add(1, Relaxed);
        Ok(goal)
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
        let is_alone = self.kept().as_ref().is_some_and(|open| open.is_alone);
        if is_alone && self.has_room() {
            *self.kept() = None;
        }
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
