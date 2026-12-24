/**
 * How many articles are unread is asked after every change, and counting them each time means going through all
 * articles. So the database keeps two numbers up to date: how many articles a feed has here, and how many of those a
 * person has read or hidden. Triggers do that, because marks and articles come and go in many places.
 */

/** SQL for what is unread in a feed `f` of which the person has `r` in read_counts. */
export const unreadCount = '(f.article_count - ifnull(r.count, 0))'
export const joinReadCounts = `LEFT JOIN read_counts r ON r.user_id = s.user_id AND r.feed_id = s.feed_id`

const isRead = (row: string) => `(${row}.read = 1 OR ${row}.muted = 1)`

/** One mark more or less that counts, as long as its article is here. */
const countMark = (row: string, step: 1 | -1) =>
  `INSERT INTO read_counts (user_id, feed_id, count) SELECT ${row}.user_id, a.feed_id, ${step} FROM articles a
    WHERE a.id = ${row}.article_id AND ${isRead(row)}
    ON CONFLICT (user_id, feed_id) DO UPDATE SET count = count + excluded.count;`

/** One article more or less in a feed. Marks can be there before their article comes, and after it is gone. */
const countArticle = (row: string, step: 1 | -1) =>
  `UPDATE feeds SET article_count = article_count + ${step} WHERE id = ${row}.feed_id;
  INSERT INTO read_counts (user_id, feed_id, count) SELECT m.user_id, ${row}.feed_id, ${step} FROM marks m
    WHERE m.article_id = ${row}.id AND ${isRead('m')}
    ON CONFLICT (user_id, feed_id) DO UPDATE SET count = count + excluded.count;`

const trigger = (name: string, event: string, work: string) =>
  `CREATE TRIGGER ${name} AFTER ${event} BEGIN ${work} END`

/** Counts everything. That is also done every day, so that a mistake would not stay. */
export const countAll = [
  `UPDATE feeds SET article_count = n.count FROM
    (SELECT f.id, (SELECT count(*) FROM articles a WHERE a.feed_id = f.id) AS count FROM feeds f) n
    WHERE n.id = feeds.id AND n.count <> feeds.article_count`,
  'DELETE FROM read_counts',
  `INSERT INTO read_counts (user_id, feed_id, count) SELECT m.user_id, a.feed_id, count(*) FROM marks m
    JOIN articles a ON a.id = m.article_id WHERE ${isRead('m')} GROUP BY m.user_id, a.feed_id`,
]

/** A step of the migrations. Devices have done it already, so a change to it needs a step of its own in schema.ts. */
export const countingStep = [
  'ALTER TABLE feeds ADD COLUMN article_count INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE read_counts (user_id TEXT NOT NULL, feed_id TEXT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY (user_id, feed_id))`,
  ...countAll,
  trigger('articles_added', 'INSERT ON articles', countArticle('NEW', 1)),
  trigger('articles_removed', 'DELETE ON articles', countArticle('OLD', -1)),
  trigger(
    'articles_moved',
    'UPDATE OF id, feed_id ON articles WHEN NEW.id <> OLD.id OR NEW.feed_id <> OLD.feed_id',
    countArticle('OLD', -1) + countArticle('NEW', 1),
  ),
  trigger('marks_added', `INSERT ON marks WHEN ${isRead('NEW')}`, countMark('NEW', 1)),
  trigger('marks_removed', `DELETE ON marks WHEN ${isRead('OLD')}`, countMark('OLD', -1)),
  trigger(
    'marks_moved',
    `UPDATE OF user_id, article_id, read, muted ON marks WHEN ${isRead('NEW')} <> ${isRead('OLD')}
      OR NEW.article_id <> OLD.article_id OR NEW.user_id <> OLD.user_id`,
    countMark('OLD', -1) + countMark('NEW', 1),
  ),
]
