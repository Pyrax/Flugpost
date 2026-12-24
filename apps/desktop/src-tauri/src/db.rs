//! SQLite for the engine. It runs outside of the window, so a slow query never holds up scrolling.

use rusqlite::{Connection, params_from_iter, types::Value as Sql, types::ValueRef};
use serde::Deserialize;
use serde_json::{Map, Number, Value};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::State;

/// Opens with the first question. If that fails, the window can say why, and the next question tries it again.
pub struct Db {
    path: PathBuf,
    connection: Mutex<Option<Connection>>,
}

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
        }
    }

    fn open(&self) -> rusqlite::Result<Connection> {
        let connection = Connection::open(&self.path)?;
        // After a large change, the file beside the database would keep its size for good without a limit.
        connection.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; \
             PRAGMA journal_size_limit = 4000000",
        )?;
        connection.set_prepared_statement_cache_capacity(200);
        Ok(connection)
    }

    fn with<T>(
        &self,
        work: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
    ) -> rusqlite::Result<T> {
        // A panic in another command left the connection as it was, so it can still be used.
        let mut kept = self
            .connection
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        match &mut *kept {
            Some(connection) => work(connection),
            empty => work(empty.insert(self.open()?)),
        }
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
    fn has_the_full_text_search_the_engine_needs() {
        let db = Db::new(Path::new(":memory:"));
        db.all(
            "CREATE VIRTUAL TABLE f USING fts5 (a, content='', contentless_delete=1)",
            vec![],
        )
        .unwrap();
    }
}
