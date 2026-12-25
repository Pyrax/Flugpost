//! SQLite for the engine. It runs outside of the window, so a slow query never holds up scrolling.

use rusqlite::{Connection, ffi, params_from_iter, types::Value as Sql, types::ValueRef};
use serde::Deserialize;
use serde_json::{Map, Number, Value};
use std::{
    ffi::OsString,
    fs, io,
    path::{Path, PathBuf},
    sync::{
        Mutex, MutexGuard, PoisonError,
        atomic::{AtomicBool, AtomicUsize, Ordering::Relaxed},
    },
    time::{Duration, SystemTime},
};
use tauri::State;

/// Opens with the first question. If that fails, the window can say why, and the next question tries it again.
pub struct Db {
    path: PathBuf,
    connection: Mutex<Option<Open>>,
    may_be_alone: bool,
    /// Only the rescue may write into the new database before everything is there.
    is_rescuing: AtomicBool,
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
            is_rescuing: AtomicBool::new(false),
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
        // The page keeps a note of a rescue too, but a browser writes it down only some seconds later. Without it, half of
        // the articles would look like all of them.
        if self.rescued().exists() && !self.is_rescuing.load(Relaxed) {
            return Err(rusqlite::Error::SqliteFailure(
                ffi::Error::new(ffi::SQLITE_CORRUPT),
                Some("database disk image is malformed".into()),
            ));
        }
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

    /// The damaged database while it is being rescued. As long as it has this name, the new one is not complete.
    fn rescued(&self) -> PathBuf {
        self.path.with_file_name("flugpost-rescue.db")
    }

    /// Where it stays after that. They are deleted from the last one down, so there is no gap between the numbers.
    fn place(&self, number: usize) -> PathBuf {
        self.path
            .with_file_name(format!("flugpost-damaged-{number}.db"))
    }

    fn places(&self) -> usize {
        (1..)
            .take_while(|&number| self.place(number).exists())
            .count()
    }

    /// The app may end between any two of the steps below. With a damaged database and no new one, the files beside the
    /// new one belong to the damaged one.
    fn reunite(&self) -> io::Result<()> {
        if self.path.exists() {
            return Ok(());
        }
        move_beside(&self.path, &self.rescued())
    }

    /// Moves a damaged database out of the way and says where it is. The next question begins a new one, or goes on with
    /// the one from a rescue that was interrupted.
    fn move_aside(&self) -> io::Result<PathBuf> {
        let mut kept = self.kept();
        *kept = None;
        let goal = self.rescued();
        if goal.exists() {
            // The app may have ended inside of finish(), which moves these first.
            move_beside(&self.place(self.places() + 1), &goal)?;
        } else {
            fs::rename(&self.path, &goal)?;
            MOVES.fetch_add(1, Relaxed);
        }
        self.reunite()?;
        self.is_rescuing.store(true, Relaxed);
        Ok(goal)
    }

    /// Without room for a new database, the damaged one comes back to its place, because most of it can still be read.
    /// Says how large it is.
    fn move_back(&self) -> io::Result<u64> {
        let mut kept = self.kept();
        *kept = None;
        let from = self.rescued();
        let size = |end| fs::metadata(named(&from, end)).map(|file| file.len());
        let all = size("")? + size("-wal").unwrap_or(0);
        // On a full disk, the new one is only whole together with the file beside it. SQLite begins anew with an empty one.
        let new = fs::File::options()
            .write(true)
            .truncate(true)
            .open(&self.path);
        is_missing_or(new.map(drop))?;
        for end in ["-wal", "-shm", ""] {
            is_missing_or(fs::remove_file(named(&self.path, end)))?;
        }
        move_beside(&from, &self.path)?;
        fs::rename(&from, &self.path)?;
        MOVES.fetch_add(1, Relaxed);
        self.is_rescuing.store(false, Relaxed);
        Ok(all)
    }

    /// Everything is in the new database, or the person wants to begin anew.
    fn finish(&self) -> io::Result<()> {
        let mut kept = self.kept();
        *kept = None;
        let from = self.rescued();
        if from.exists() {
            self.reunite()?;
            // It has the date of its last change otherwise, and nobody would know when it may go.
            let _ = fs::File::options()
                .write(true)
                .open(&from)
                .and_then(|file| file.set_modified(SystemTime::now()));
            let goal = self.place(self.places() + 1);
            move_beside(&from, &goal)?;
            fs::rename(from, goal)?;
        }
        self.is_rescuing.store(false, Relaxed);
        Ok(())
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
            .map(|Statement { sql, params }| self.all(&sql, params).map_err(words))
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

/// SQLite only says that something went wrong when the small file beside a database does not fit on the disk any more.
fn words(error: rusqlite::Error) -> String {
    match error {
        rusqlite::Error::SqliteFailure(code, _)
            if code.extended_code.get() == ffi::SQLITE_IOERR_SHMSIZE =>
        {
            "database or disk is full".into()
        }
        other => other.to_string(),
    }
}

/// The first of these has what was stored last.
fn move_beside(from: &Path, to: &Path) -> io::Result<()> {
    for end in ["-wal", "-shm"] {
        is_missing_or(fs::rename(named(from, end), named(to, end)))?;
    }
    Ok(())
}

fn is_missing_or(done: io::Result<()>) -> io::Result<()> {
    done.or_else(|error| match error.kind() {
        io::ErrorKind::NotFound => Ok(()),
        _ => Err(error),
    })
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
    db.batch(statements).map_err(words)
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

/// Whether a rescue is not over yet, also when the page remembers it in another way.
#[tauri::command(async)]
pub fn db_is_half(db: State<'_, Db>) -> bool {
    db.rescued().exists()
}

/// Ends the rescue, so that the app opens the new database.
#[tauri::command(async)]
pub fn db_done(db: State<'_, Db>) -> Answer<()> {
    db.finish().map_err(|error| error.to_string())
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
        let count = |db: &Db| db.all("SELECT * FROM a", vec![]).map(|rows| rows.len());
        let first = folder.join("flugpost-damaged-1.db");
        let goal = db.move_aside().unwrap();
        db.batch(run("CREATE TABLE b (n INTEGER)")).unwrap();
        // The work in the background waits until everything is there, and so does the next start of the app.
        let next = Db::new(&path);
        for other in [&second, &next] {
            assert!(count(other).unwrap_err().to_string().contains("malformed"));
        }
        // The rescue goes on with the same two files after that.
        assert_eq!(next.move_aside().unwrap(), goal);
        assert!(next.all("SELECT * FROM b", vec![]).unwrap().is_empty());
        next.finish().unwrap();
        assert!(second.all("SELECT * FROM b", vec![]).unwrap().is_empty());
        assert!(!goal.exists());
        assert_eq!(count(&Db::new(&first)).unwrap(), 1);

        // The disk has no room for a new one.
        next.batch(run("CREATE TABLE a (n INTEGER)")).unwrap();
        next.move_aside().unwrap();
        next.batch(run("CREATE TABLE half (n INTEGER)")).unwrap();
        assert!(next.move_back().unwrap() > 0);
        assert!(!goal.exists() && first.exists());
        for db in [&next, &second] {
            assert!(db.all("SELECT * FROM half", vec![]).is_err());
            assert_eq!(count(db).unwrap(), 0);
        }
        // There is nothing left to bring back, and the database stays.
        assert!(next.move_back().is_err());
        assert_eq!(count(&next).unwrap(), 0);

        next.clear(Duration::from_secs(60)).unwrap();
        assert!(first.exists());
        next.clear(Duration::ZERO).unwrap();
        assert!(!first.exists());
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn loses_nothing_when_the_app_ends_in_the_middle_of_a_move() {
        let folder = std::env::temp_dir().join(format!("flugpost-moves-{}", std::process::id()));
        let (path, goal) = (
            folder.join("flugpost.db"),
            folder.join("flugpost-rescue.db"),
        );
        let last = folder.join("flugpost-damaged-1.db");
        let run = |sql: &str| {
            vec![Statement {
                sql: sql.into(),
                params: vec![],
            }]
        };
        // On the way there the database goes first, and on the way back it goes last. So both leave the file beside it at
        // the place of the new one, which is not there. At the end of a rescue, it goes last too.
        for (left, has_new) in [(&path, false), (&last, true)] {
            for is_over in [false, true] {
                fs::create_dir_all(&folder).unwrap();
                let source = folder.join("source.db");
                let db = Db::new(&source);
                db.batch(run("CREATE TABLE a (n INTEGER)")).unwrap();
                db.batch(run("INSERT INTO a VALUES (1)")).unwrap();
                // While it is open, the row is only in the file beside it.
                fs::copy(&source, &goal).unwrap();
                fs::copy(named(&source, "-wal"), named(left, "-wal")).unwrap();
                drop(db);
                if has_new {
                    fs::write(&path, "").unwrap();
                }

                let next = Db::new(&path);
                assert!(next.all("SELECT * FROM a", vec![]).is_err());
                let place = if is_over {
                    next.finish().unwrap();
                    last.clone()
                } else {
                    next.move_aside().unwrap()
                };
                next.batch(run("CREATE TABLE new (n INTEGER)")).unwrap();
                let found = Connection::open(place).unwrap();
                let count = found.query_row("SELECT count(*) FROM a", [], |row| row.get(0));
                assert_eq!(count, Ok(1));
                drop((next, found));
                fs::remove_dir_all(&folder).unwrap();
            }
        }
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
