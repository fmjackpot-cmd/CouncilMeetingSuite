const ROOM_LIST_INACTIVITY_MS = 12 * 60 * 60 * 1000;

export function createRoomStore(database) {
  return {
    async listOpenRooms() {
      const { results } = await database.prepare(
        "SELECT id, name, last_seen AS lastSeen, json_extract(data, '$.files') AS files FROM suite_rooms WHERE open = 1 AND last_seen > 0 AND last_seen > ? ORDER BY name, id",
      ).bind(Date.now() - ROOM_LIST_INACTIVITY_MS).all();
      return results.map(room => ({ ...room, files: room.files ? JSON.parse(room.files) : undefined }));
    },
    async hasOpenName(name) {
      return Boolean(await database.prepare(
        'SELECT 1 FROM suite_rooms WHERE open = 1 AND lower(trim(name)) = lower(trim(?)) LIMIT 1',
      ).bind(name).first());
    },
    async getWithMetadata(key) {
      const row = await database.prepare('SELECT data, etag FROM suite_rooms WHERE id = ?').bind(key.slice(5)).first();
      return row ? { data: JSON.parse(row.data), etag: row.etag } : null;
    },
    async setJSON(key, room, options) {
      const id = key.slice(5);
      const etag = crypto.randomUUID();
      const values = [room.name, Number(room.open), room.lastSeen, JSON.stringify(room), etag];
      const statement = options.onlyIfNew
        ? database.prepare(`INSERT INTO suite_rooms (name, open, last_seen, data, etag, id)
          SELECT ?, ?, ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM suite_rooms WHERE open = 1 AND lower(trim(name)) = lower(trim(?)))
          ON CONFLICT(id) DO NOTHING`).bind(...values, id, room.name)
        : database.prepare(`UPDATE suite_rooms SET name = ?, open = ?, last_seen = ?, data = ?, etag = ?
          WHERE id = ? AND etag = ?`).bind(...values, id, options.onlyIfMatch);
      const result = await statement.run();
      return { modified: result.meta.changes === 1 };
    },
  };
}