"use strict";

// A submission note and a reply can share a timestamp. Joining on MAX(time)
// would duplicate the thread and its unread count. Pick a single stable row.
function latestMessageId(db, applicationColumn) {
  return db("messages as latest")
    .select("latest.id")
    .whereColumn("latest.application_id", applicationColumn)
    .orderBy("latest.created_at", "desc")
    .orderBy("latest.id", "desc")
    .limit(1);
}

module.exports = { latestMessageId };
