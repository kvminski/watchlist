import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { securityHeaders } from '../src/security-settings.js';

export default defineConfig({
    define: {
        'import.meta.env.VITE_WATCHLIST_TMDB_PREVIEW': JSON.stringify('true'),
    },
    devtools: {
        apply: 'serve',
    },

    plugins: [
        react(),
    ],

    build: { assetsInlineLimit: 0 },
    preview: { host: '127.0.0.1', cors: false, headers: securityHeaders },
    server: {
        cors: false,
        host: '127.0.0.1',
        port: 5173,
        strictPort: true,
        fs: {
            allow: [
                fileURLToPath(new URL('.', import.meta.url)),
                fileURLToPath(new URL('../shared/', import.meta.url)),
            ],
            deny: ['.env', '.env.*', '*.{crt,pem,key,p12,pfx,cer,der}', '.npmrc', '.yarnrc.yml', '**/.git/**', '**/data/**', '**/backups/**', '**/coverage/**', '**/AGENTS.md', '**/PROJECT_CONTEXT.md', '**/README.local.md', '**/*.test.*'],
        },

        proxy: {
            '/api/tmdb': {
                target: 'http://127.0.0.1:3000',
                bypass(req) {
                    if (['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) &&
                        /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host ?? '')) {
                        return;
                    }
                    return false;
                },
            },
            '/api': {
                target: 'http://127.0.0.1:3000',
            },
        },
    },
});
