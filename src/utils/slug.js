import slugify from 'slugify';

const allowedTables = {
  articles: 220,
  categories: 120,
  tags: 100,
};

export async function createUniqueSlug(
  connection,
  table,
  value,
  excludeId = null
) {
  const maxLength = allowedTables[table];

  if (!maxLength) {
    throw new Error('Invalid slug table.');
  }

  const fallback = table === 'articles'
    ? 'news'
    : table === 'categories'
      ? 'category'
      : 'tag';

  const base =
    slugify(String(value || ''), {
      lower: true,
      strict: true,
      trim: true,
    }) || fallback;

  const stem = base.slice(0, maxLength);

  let candidate = stem;
  let suffix = 2;

  while (true) {
    const [rows] = excludeId
      ? await connection.query(
          `SELECT id FROM ${table}
           WHERE slug = ? AND id <> ?
           LIMIT 1`,
          [candidate, excludeId]
        )
      : await connection.query(
          `SELECT id FROM ${table}
           WHERE slug = ?
           LIMIT 1`,
          [candidate]
        );

    if (!rows.length) {
      return candidate;
    }

    const suffixText = `-${suffix}`;

    candidate =
      stem.slice(0, maxLength - suffixText.length) +
      suffixText;

    suffix += 1;
  }
}