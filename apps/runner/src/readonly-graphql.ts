import { parse, Kind } from 'graphql';

export function readonlyDocumentQuery(raw: string | null): boolean {
  if (!raw || raw.length > 65536) return false;
  try {
    const payload = JSON.parse(raw);
    const queries = Array.isArray(payload) ? payload : [payload];
    return queries.length > 0 && queries.length <= 4 && queries.every(item => {
      if (typeof item?.query !== 'string') return false;
      const document = parse(item.query, { maxTokens: 2000 });
      return document.definitions.length > 0 && document.definitions.every(definition =>
        definition.kind === Kind.OPERATION_DEFINITION && definition.operation === 'query'
        && definition.selectionSet.selections.length > 0 && definition.selectionSet.selections.every(root =>
          root.kind === Kind.FIELD && ['pages', 'localization'].includes(root.name.value)
          && root.selectionSet?.selections.every(field => field.kind === Kind.FIELD
            && (field.name.value === '__typename' || (root.name.value === 'pages' ? field.name.value === 'tree' : field.name.value === 'translations')))));
    });
  } catch { return false; }
}
