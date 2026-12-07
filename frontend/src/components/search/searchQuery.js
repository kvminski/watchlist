export function isSearchQuery(value) {
    return Array.from(value).length <= 100 && Array.from(value).every(character => character.codePointAt(0) >= 32 && character.codePointAt(0) !== 127) &&
        (value.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;
}

export function searchDestination(query, page = 1) {
    const params = new URLSearchParams({ q: query.trim() });
    if (page > 1) params.set('page', page);
    return `/search?${params}`;
}
