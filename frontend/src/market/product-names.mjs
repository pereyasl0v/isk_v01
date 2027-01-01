const normalize = text => (text || '').normalize('NFKC').toLowerCase().replaceAll('ё','е').trim().replace(/\s+/g,' ');

export function nameOptions({catalog = [], names = []}) {
 const options = catalog.map(item => ({
  ...item, title: normalize(item.name),
  terms: [item.name, ...item.aliases, item.article].filter(Boolean).map(normalize),
 }));
 const seen = new Set(options.flatMap(item => [item.title, ...item.aliases.map(normalize)]));
 for (const name of names) {
  const title = normalize(name);
  if (!title || seen.has(title)) continue;
  seen.add(title);
  options.push({name,title,terms:[title]});
 }
 return options;
}

export function suggestions(options, value, catalogId) {
 const query = normalize(value);
 const selected = catalogId && options.find(item => item.id === catalogId);
 if (!query) return {matches:[], selected};
 const ranked = [];
 for (const item of options) {
  const rank = item.title === query ? 0 : item.terms.includes(query) ? 1 :
   item.terms.some(term => term.startsWith(query)) ? 2 : item.terms.some(term => term.includes(query)) ? 3 : 4;
  if (rank < 4) ranked.push({item,rank});
 }
 ranked.sort((a,b) => a.rank-b.rank || Number(!!b.item.id)-Number(!!a.item.id));
 const matches = ranked.slice(0,8).map(hit => hit.item);
 const exact = ranked.find(hit => hit.rank <= 1 && hit.item.id)?.item || (ranked[0]?.rank === 0 && ranked[0].item);
 return {matches,selected,exact};
}

export function applyChoices(draft, choices) {
 return {...draft, products:draft.products.map(line => choices.has(line.id)
  ? {...line,catalogId:choices.get(line.id)} : line)};
}

export function currentDraft(draft, options) {
 const byId = new Map(options.filter(item => item.id).map(item => [item.id,item.name]));
 let changed = false;
 const products = draft.products.map(row => {
  const name = byId.get(row.catalogId);
  if (!name || name === row.name) return row;
  changed = true;
  return {...row,name};
 });
 return changed ? {...draft,products} : draft;
}
