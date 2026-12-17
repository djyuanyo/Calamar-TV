/** Fold search labels only; never use this for IDs, routes or exact filters. */
export function foldSearchText(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es');
}

/** Build a text predicate without modifying the searchable channel records. */
export function matchChannelText(query, { includeRegion = true } = {}) {
  const needle = foldSearchText(query).trim();
  return channel => foldSearchText([channel.name, includeRegion ? channel.region : '', channel.group].filter(Boolean).join(' ')).includes(needle);
}
