import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const configuration = new URL('../../data/local-reader.json', import.meta.url);

export function readLocalReader(path = configuration) {
    let source;
    try {
        source = readFileSync(path, 'utf8');
    } catch (error) {
        if (error.code === 'ENOENT') return null;
        throw error;
    }

    const { snapshot } = JSON.parse(source);
    if (typeof snapshot !== 'string' || !/^private-rankings-v1-[a-f0-9]{64}\.json$/.test(snapshot)) {
        throw new Error('Invalid local TMDB ranking snapshot name.');
    }
    return fileURLToPath(new URL(`../../data/tmdb-catalogue-production/${snapshot}`, import.meta.url));
}
