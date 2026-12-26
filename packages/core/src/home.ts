/**
 * Whether the front page takes the articles of a feed. Someone can leave out a whole folder there. It begins with the
 * few folders, because most people leave out none, and a server pays for each row.
 */
export const isOnHome = (feed: string, user: string) =>
  `${feed} NOT IN (SELECT o.feed_id FROM folders d CROSS JOIN subscriptions o ON o.user_id = d.user_id AND o.folder_id = d.id
    WHERE d.user_id = ${user} AND d.deleted = 0 AND json_extract(d.options, '$.onHome') = 0)`
