import { MemoryRouter } from 'react-router-dom';

import {
    act,
    render,
    screen,
    waitFor,
    within,
} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';

import App from './App.jsx';

function RankingsRouter({ children }) {
    return <MemoryRouter initialEntries={['/rankings']}>{children}</MemoryRouter>;
}

import { getRanking } from './api/rankings.js';

import {
    createRankingItem,
    createRankingResponse,
} from './test/fixtures/rankings.js';

vi.mock('./api/rankings.js', () => ({
    getRanking: vi.fn(),
}));

function createDeferredPromise() {
    let resolve;
    let reject;

    const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
    });

    return {
        promise,
        resolve,
        reject,
    };
}

function mockRankingResponse(
    ranking = 'allTimeBest',
    offset = 0,
    totalCount = 123,
) {
    return createRankingResponse({
        ranking,
        totalCount,
        offset,

        items: [
            createRankingItem({
                id: String(offset + 1),
                rank: offset + 1,
            }),
        ],
    });
}

async function renderLoadedApp() {
    getRanking.mockResolvedValueOnce(
        mockRankingResponse(),
    );

    const result = render(<App />, { wrapper: RankingsRouter });

    await screen.findByRole('list', {
        name: 'TV series ranking',
    });

    return result;
}

function getButton(name) {
    return screen.getByRole('button', {
        name,
    });
}

function expectRankingRequest(
    ranking,
    offset = 0,
) {
    expect(getRanking).toHaveBeenLastCalledWith(
        ranking,
        {
            limit: 50,
            offset,
            signal: expect.any(AbortSignal),
        },
    );
}

describe('App integration', () => {
    beforeEach(() => {
        getRanking.mockReset();

        vi.spyOn(window, 'scrollTo')
            .mockImplementation(() => {});
    });

    it('APP-01: renders the main application layout', async () => {
        await renderLoadedApp();

        expect(
            screen.getByRole('main'),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('navigation', {
                name: 'Main navigation',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'TV Series Rankings',
                level: 1,
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('group', {
                name: 'Ranking categories',
            }),
        ).toBeInTheDocument();
    });

    it('APP-02: requests the default ranking on startup', async () => {
        await renderLoadedApp();

        expect(getRanking).toHaveBeenCalledTimes(1);

        expectRankingRequest('allTimeBest');
    });

    it('APP-03: displays a loading state while the request is pending', () => {
        const deferred = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            screen.getByRole('status', {
                name: 'Loading rankings',
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('list', {
                name: 'TV series ranking',
            }),
        ).not.toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();
    });

    it('APP-04: replaces the loading state with the ranking after success', async () => {
        const deferred = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            screen.getByRole('status', {
                name: 'Loading rankings',
            }),
        ).toBeInTheDocument();

        await act(async () => {
            deferred.resolve(
                mockRankingResponse(),
            );
        });

        expect(
            screen.getByRole('list', {
                name: 'TV series ranking',
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('status', {
                name: 'Loading rankings',
            }),
        ).not.toBeInTheDocument();
    });

    it('APP-05: displays the active ranking heading', async () => {
        await renderLoadedApp();

        expect(
            screen.getByRole('heading', {
                name: 'All-Time Best',
                level: 2,
            }),
        ).toBeInTheDocument();
    });

    it('APP-06: displays the formatted total title count', async () => {
        getRanking.mockResolvedValueOnce(
            mockRankingResponse(
                'allTimeBest',
                0,
                8905,
            ),
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            await screen.findByText('8,905 titles'),
        ).toBeInTheDocument();
    });

    it('APP-07: displays the series returned by the API', async () => {
        getRanking.mockResolvedValueOnce(
            createRankingResponse(),
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            await screen.findByRole('heading', {
                name: 'Breaking Bad',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Game of Thrones',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Chernobyl',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            within(screen.getByRole('list', { name: 'TV series ranking' })).getAllByRole('listitem'),
        ).toHaveLength(3);
    });

    it('prefers original titles in Best of Poland and preserves series links', async () => {
        getRanking.mockResolvedValueOnce(createRankingResponse({
            ranking: 'bestOfPoland',
            totalCount: 4,
            items: [
                createRankingItem({
                    imdb_id: 'tt15096728',
                    primary_title: 'High Water',
                    original_title: 'Wielka woda',
                }),
                createRankingItem({
                    id: '2',
                    rank: 2,
                    imdb_id: 'tt29420686',
                    primary_title: '1670',
                    original_title: null,
                }),
                createRankingItem({
                    id: '3',
                    rank: 3,
                    imdb_id: 'tt37986748',
                    primary_title: 'Scheda',
                    original_title: ' ',
                }),
                createRankingItem({
                    id: '4',
                    rank: 4,
                    imdb_id: 'tt99000001',
                    primary_title: 'Blinded by the Lights',
                    original_title: 'Ślepnąc od świateł',
                }),
            ],
        }));

        render(
            <MemoryRouter initialEntries={['/?ranking=bestOfPoland']}>
                <App />
            </MemoryRouter>,
        );

        expect(await screen.findByRole('link', { name: 'Wielka woda' }))
            .toHaveAttribute('href', '/series/tt15096728');
        expect(screen.queryByRole('link', { name: 'High Water' })).not.toBeInTheDocument();
        expect(screen.getByRole('link', { name: '1670' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Scheda' })).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Ślepnąc od świateł' }))
            .toHaveAttribute('href', '/series/tt99000001');
    });

    it('APP-08: displays pagination for the loaded ranking', async () => {
        await renderLoadedApp();

        expect(
            screen.getByRole('navigation', {
                name: 'Ranking pagination',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText('Page 1 / 3'),
        ).toBeInTheDocument();

        expect(
            screen.getByText('Showing 1–50 of 123 titles'),
        ).toBeInTheDocument();
    });

    it.each([
        [
            'APP-09',
            'New Releases',
            'newReleases',
            'New Releases',
        ],
        [
            'APP-10',
            'Long-running Series',
            'longRunningSeries',
            'Long-running Series',
        ],
        [
            'APP-11',
            'Best Miniseries',
            'bestMiniseries',
            'Best Miniseries',
        ],
        [
            'APP-12',
            'Korean Dramas',
            'koreanDramas',
            'Korean Dramas',
        ],
    ])(
        '%s: switches to the %s ranking',
        async (_id, label, rankingId, heading) => {
            const user = userEvent.setup();

            await renderLoadedApp();

            getRanking.mockResolvedValueOnce(
                mockRankingResponse(rankingId),
            );

            await user.click(
                getButton(label),
            );

            expect(
                await screen.findByRole('heading', {
                    name: heading,
                    level: 2,
                }),
            ).toBeInTheDocument();

            expectRankingRequest(rankingId);

            expect(getRanking).toHaveBeenCalledTimes(2);

            expect(
                getButton(label),
            ).toHaveAttribute('aria-pressed', 'true');

            expect(
                getButton('All-Time Best'),
            ).toHaveAttribute('aria-pressed', 'false');
        },
    );

    it('APP-13: does not reload the currently active ranking', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        await user.click(
            getButton('All-Time Best'),
        );

        expect(getRanking).toHaveBeenCalledTimes(1);

        expect(
            screen.getByRole('heading', {
                name: 'All-Time Best',
            }),
        ).toBeInTheDocument();
    });

    it('APP-14: loads the next ranking page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 50),
        );

        await user.click(
            getButton('Next'),
        );

        expect(
            await screen.findByText('Page 2 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('allTimeBest', 50);

        expect(
            screen.getByText('#51'),
        ).toBeInTheDocument();

        expect(
            screen.queryByText('#1'),
        ).not.toBeInTheDocument();
    });

    it('APP-15: loads the previous ranking page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 50),
        );

        await user.click(
            getButton('Next'),
        );

        await screen.findByText('Page 2 / 3');

        getRanking.mockResolvedValueOnce(
            mockRankingResponse(),
        );

        await user.click(
            getButton('Previous'),
        );

        expect(
            await screen.findByText('Page 1 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('allTimeBest', 0);

        expect(
            screen.getByText('#1'),
        ).toBeInTheDocument();
    });

    it('APP-16: loads the last ranking page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 100),
        );

        await user.click(
            getButton('Last'),
        );

        expect(
            await screen.findByText('Page 3 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('allTimeBest', 100);

        expect(
            getButton('Next'),
        ).toBeDisabled();

        expect(
            getButton('Last'),
        ).toBeDisabled();
    });

    it('APP-17: returns to the first ranking page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 100),
        );

        await user.click(
            getButton('Last'),
        );

        await screen.findByText('Page 3 / 3');

        getRanking.mockResolvedValueOnce(
            mockRankingResponse(),
        );

        await user.click(
            getButton('First'),
        );

        expect(
            await screen.findByText('Page 1 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('allTimeBest', 0);

        expect(
            getButton('First'),
        ).toBeDisabled();

        expect(
            getButton('Previous'),
        ).toBeDisabled();
    });

    it('APP-18: resets pagination when the ranking category changes', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 100),
        );

        await user.click(
            getButton('Last'),
        );

        await screen.findByText('Page 3 / 3');

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('bestMiniseries'),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        expect(
            await screen.findByRole('heading', {
                name: 'Best Miniseries',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText('Page 1 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('bestMiniseries', 0);

        expect(getRanking).toHaveBeenCalledTimes(3);
    });

    it('APP-19: scrolls to the top when changing the page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse('allTimeBest', 50),
        );

        await user.click(
            getButton('Next'),
        );

        await waitFor(() => {
            expect(window.scrollTo).toHaveBeenCalledWith({
                top: 0,
                behavior: 'instant',
            });
        });

        await screen.findByText('Page 2 / 3');

        expect(window.scrollTo).toHaveBeenCalledTimes(1);
    });
});
