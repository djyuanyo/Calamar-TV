const KEY = /^[A-Za-z0-9_-]{20,80}$/;

/** Stage-only coordinator. The storage adapters are mandatory so a caller cannot
 * accidentally approve a plan with no media registry or no atomic publishing.
 *
 * prepareRegistry installs an inactive generation containing every registered
 * opaque ID. commitCatalog publishes one gated revision with an explicit
 * precondition. activateRegistry must be recoverable/idempotent. If the last
 * step fails, the same private journal is retained for safe retry (don't undo a
 * successful catalogue commit based only on a network timeout).
 */
export function driveImportApply({ lock, takePreview, prepareRegistry, commitCatalog, activateRegistry }) {
  if ([lock,takePreview,prepareRegistry,commitCatalog,activateRegistry].some(fn=>typeof fn !== 'function'))
    throw Error('A private import needs a staging registry and conditional catalogue writer.');
  return async ({ member, revision, baseRevision }) => {
    if (!member?.uid || member.administrator !== true || member.verified !== true ||
        member.blocked !== false || member.deleted !== false || member.anonymous !== false)
      throw Error('Esta cuenta no puede importar desde Drive.');
    if (!KEY.test(revision || '') || typeof baseRevision !== 'string' || (baseRevision && !KEY.test(baseRevision))
      || revision === baseRevision) throw Error('Revisión de importación no válida.');
    return lock(async () => {
      const row = await takePreview({ uid:member.uid, revision });
      if (!row || row.uid !== member.uid || row.revision !== revision || row.baseRevision !== baseRevision
        || row.expires <= Date.now() || row.complete !== true || !row.sectionWrites ||
        !Array.isArray(row.registry?.files)) throw Error('La vista previa ha caducado o cambió.');
      if (Object.keys(row.sectionWrites).length !== 1 || !Object.hasOwn(row.sectionWrites,'series'))
        throw Error('El lote intenta modificar la configuración o un catálogo ajeno.');
      const playable = new Set(row.registry.files.map(item=>item.id));
      for (const [section, items] of Object.entries(row.sectionWrites)) {
        if (section !== 'series' || !Array.isArray(items))
          throw Error('El lote no corresponde al importador de Series.');
        for (const item of items) {
          if (!item || item.pendingIdentification === true || !Array.isArray(item.episodes))
            throw Error('El lote contiene una serie pendiente de identificar.');
          for (const chapter of item.episodes) {
            if (!chapter || 'url' in chapter || 'mirrors' in chapter || !KEY.test(chapter.mediaId || '') || !playable.has(chapter.mediaId))
              throw Error('Falta el vídeo protegido de un capítulo.');
          }
        }
      }
      const staged = await prepareRegistry({ revision, previousRevision:baseRevision, rows:row.registry.files });
      if (!staged || staged.revision !== revision || staged.protectedPlayback !== true)
        throw Error('Los vídeos todavía no están listos para reproducirse con sesión.');
      // The writer is idempotent by revision and rejects a different current base.
      const published = await commitCatalog({ revision, baseRevision, sectionWrites:row.sectionWrites });
      if (!published || published.revision !== revision) throw Error('No se pudo confirmar la publicación privada.');
      const active = await activateRegistry({ revision, staged });
      if (!active || active.revision !== revision) throw Error('El lote queda a la espera de activar su registro protegido.');
      return { revision, published:true };
    });
  };
}
