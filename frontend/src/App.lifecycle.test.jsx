import { MemoryRouter } from 'react-router-dom';

import {
    act,
    render,
    screen,
} from '@testing-library/react';

import userEvent from '@testing-library/user-event';

import {
    afterEach,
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

function mockRankingResponse(overrides = {}) {
    return createRankingResponse({
        ranking: 'allTimeBest',
        totalCount: 123,
        offset: 0,

        items: [
            createRankingItem({
                id: '1',
                rank: 1,
                primary_title: 'Breaking Bad',
            }),
        ],

        ...overrides,
    });
}

function getButton(name) {
    return screen.getByRole('button', {
        name,
    });
}

function getLoadingState() {
    return screen.getByRole('status', {
        name: 'Loading rankings',
    });
}

function queryLoadingState() {
    return screen.queryByRole('status', {
        name: 'Loading rankings',
    });
}

function queryRankingList() {
    return screen.queryByRole('list', {
        name: 'TV series ranking',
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

async function renderFailedApp(
    message = 'Database is temporarily unavailable.',
) {
    getRanking.mockRejectedValueOnce(
        new Error(message),
    );

    const result = render(<App />, { wrapper: RankingsRouter });

    await screen.findByRole('alert');

    return result;
}

describe('App lifecycle integration', () => {
    beforeEach(() => {
        getRanking.mockReset();

        vi.spyOn(window, 'scrollTo')
            .mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('APP-20: displays an API error', async () => {
        await renderFailedApp();

        expect(
            screen.getByRole('alert'),
        ).toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Unable to load rankings',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'Database is temporarily unavailable.',
            ),
        ).toBeInTheDocument();

        expect(
            queryRankingList(),
        ).not.toBeInTheDocument();
    });

    it('APP-21: removes the loading state after an error', async () => {
        const deferred = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            getLoadingState(),
        ).toBeInTheDocument();

        await act(async () => {
            deferred.reject(
                new Error('Failed to fetch'),
            );
        });

        expect(
            queryLoadingState(),
        ).not.toBeInTheDocument();

        expect(
            screen.getByRole('alert'),
        ).toBeInTheDocument();
    });

    it('APP-22: retries the failed API request', async () => {
        const user = userEvent.setup();

        await renderFailedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse(),
        );

        await user.click(
            getButton('Try again'),
        );

        await screen.findByRole('list', {
            name: 'TV series ranking',
        });

        expect(getRanking).toHaveBeenCalledTimes(2);

        expectRankingRequest('allTimeBest', 0);
    });

    it('APP-23: displays a loading state during retry', async () => {
        const user = userEvent.setup();
        const deferred = createDeferredPromise();

        await renderFailedApp();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        await user.click(
            getButton('Try again'),
        );

        expect(
            getLoadingState(),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        expect(
            queryRankingList(),
        ).not.toBeInTheDocument();

        await act(async () => {
            deferred.resolve(
                mockRankingResponse(),
            );
        });
    });

    it('APP-24: recovers successfully after retrying', async () => {
        const user = userEvent.setup();

        await renderFailedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse(),
        );

        await user.click(
            getButton('Try again'),
        );

        expect(
            await screen.findByRole('heading', {
                name: 'Breaking Bad',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        expect(
            queryLoadingState(),
        ).not.toBeInTheDocument();
    });

    it('APP-25: displays a new error when retry also fails', async () => {
        const user = userEvent.setup();

        await renderFailedApp();

        getRanking.mockRejectedValueOnce(
            new Error('Network connection lost'),
        );

        await user.click(
            getButton('Try again'),
        );

        expect(
            await screen.findByText(
                'Network connection lost',
            ),
        ).toBeInTheDocument();

        expect(
            screen.queryByText(
                'Database is temporarily unavailable.',
            ),
        ).not.toBeInTheDocument();

        expect(
            getButton('Try again'),
        ).toBeEnabled();

        expect(getRanking).toHaveBeenCalledTimes(2);
    });

    it('APP-26: clears the error when switching ranking categories', async () => {
        const user = userEvent.setup();

        await renderFailedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'bestMiniseries',
            }),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        expect(
            await screen.findByRole('heading', {
                name: 'Best Miniseries',
                level: 2,
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        expectRankingRequest('bestMiniseries', 0);
    });

    it('APP-27: displays an empty state when the ranking has no results', async () => {
        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                totalCount: 0,
                items: [],
            }),
        );

        render(<App />, { wrapper: RankingsRouter });

        expect(
            await screen.findByRole('heading', {
                name: 'No results',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'No TV series found in this ranking.',
            ),
        ).toBeInTheDocument();

        expect(
            queryRankingList(),
        ).not.toBeInTheDocument();

        expect(
            queryLoadingState(),
        ).not.toBeInTheDocument();
    });

    it('APP-28: hides pagination for an empty ranking', async () => {
        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                totalCount: 0,
                items: [],
            }),
        );

        render(<App />, { wrapper: RankingsRouter });

        await screen.findByRole('heading', {
            name: 'No results',
        });

        expect(
            screen.queryByRole('navigation', {
                name: 'Ranking pagination',
            }),
        ).not.toBeInTheDocument();

        expect(
            screen.queryByRole('button', {
                name: 'Back to first page',
            }),
        ).not.toBeInTheDocument();
    });

    it('APP-29: displays an unavailable page state', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                totalCount: 50,
                offset: 100,
                items: [],
            }),
        );

        await user.click(
            getButton('Last'),
        );

        expect(
            await screen.findByRole('heading', {
                name: 'Page unavailable',
            }),
        ).toBeInTheDocument();

        expect(
            screen.getByText(
                'This ranking page is no longer available.',
            ),
        ).toBeInTheDocument();

        expect(
            getButton('Back to first page'),
        ).toBeEnabled();

        expect(
            queryRankingList(),
        ).not.toBeInTheDocument();
    });

    it('APP-30: returns to the first page from an unavailable page', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                totalCount: 50,
                offset: 100,
                items: [],
            }),
        );

        await user.click(
            getButton('Last'),
        );

        await screen.findByRole('heading', {
            name: 'Page unavailable',
        });

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                totalCount: 50,
            }),
        );

        await user.click(
            getButton('Back to first page'),
        );

        expect(
            await screen.findByText('Page 1 / 1'),
        ).toBeInTheDocument();

        expectRankingRequest('allTimeBest', 0);

        expect(getRanking).toHaveBeenCalledTimes(3);

        expect(
            screen.queryByRole('heading', {
                name: 'Page unavailable',
            }),
        ).not.toBeInTheDocument();
    });

    it('retries an unavailable first page without offering a no-op navigation action', async () => {
        const user = userEvent.setup();
        getRanking.mockResolvedValueOnce(mockRankingResponse({ totalCount: 50, items: [] }));
        render(<App />, { wrapper: RankingsRouter });

        expect(await screen.findByRole('heading', { name: 'Page unavailable' })).toBeVisible();
        expect(screen.queryByRole('button', { name: 'Back to first page' })).not.toBeInTheDocument();

        getRanking.mockResolvedValueOnce(mockRankingResponse({ totalCount: 50 }));
        await user.click(getButton('Try again'));

        expect(await screen.findByText('Page 1 / 1')).toBeVisible();
        expectRankingRequest('allTimeBest', 0);
        expect(getRanking).toHaveBeenCalledTimes(2);
    });

    it('APP-31: preserves the ranking category and page when retrying', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'bestMiniseries',
            }),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        await screen.findByRole('heading', {
            name: 'Best Miniseries',
        });

        getRanking.mockRejectedValueOnce(
            new Error('Failed to fetch'),
        );

        await user.click(
            getButton('Next'),
        );

        await screen.findByRole('alert');

        expectRankingRequest('bestMiniseries', 50);

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'bestMiniseries',
                offset: 50,

                items: [
                    createRankingItem({
                        id: '51',
                        rank: 51,
                    }),
                ],
            }),
        );

        await user.click(
            getButton('Try again'),
        );

        expect(
            await screen.findByText('Page 2 / 3'),
        ).toBeInTheDocument();

        expectRankingRequest('bestMiniseries', 50);

        expect(
            screen.getByText('#51'),
        ).toBeInTheDocument();

        expect(getRanking).toHaveBeenCalledTimes(4);
    });

    it('APP-32: aborts the previous request when the category changes', async () => {
        const user = userEvent.setup();
        const deferred = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        const previousSignal =
            getRanking.mock.calls[0][1].signal;

        expect(previousSignal.aborted).toBe(false);

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'bestMiniseries',
            }),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        await screen.findByRole('heading', {
            name: 'Best Miniseries',
        });

        const currentSignal =
            getRanking.mock.calls[1][1].signal;

        expect(previousSignal.aborted).toBe(true);
        expect(currentSignal.aborted).toBe(false);

        expect(currentSignal).not.toBe(previousSignal);

        await act(async () => {
            deferred.resolve(
                mockRankingResponse(),
            );
        });
    });

    it('APP-33: aborts the previous signal when the page changes', async () => {
        const user = userEvent.setup();

        await renderLoadedApp();

        const previousSignal =
            getRanking.mock.calls[0][1].signal;

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                offset: 50,
            }),
        );

        await user.click(
            getButton('Next'),
        );

        await screen.findByText('Page 2 / 3');

        const currentSignal =
            getRanking.mock.calls[1][1].signal;

        expect(previousSignal.aborted).toBe(true);
        expect(currentSignal.aborted).toBe(false);

        expectRankingRequest('allTimeBest', 50);
    });

    it('APP-34: aborts a pending request when the application unmounts', async () => {
        const deferred = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            deferred.promise,
        );

        const { unmount } = render(<App />, { wrapper: RankingsRouter });

        const signal =
            getRanking.mock.calls[0][1].signal;

        expect(signal.aborted).toBe(false);

        unmount();

        expect(signal.aborted).toBe(true);

        await act(async () => {
            deferred.resolve(
                mockRankingResponse(),
            );
        });
    });

    it('APP-35: ignores a stale successful response', async () => {
        const user = userEvent.setup();
        const previousRequest = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            previousRequest.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'bestMiniseries',

                items: [
                    createRankingItem({
                        id: '2',
                        primary_title: 'Chernobyl',
                    }),
                ],
            }),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        expect(
            await screen.findByRole('heading', {
                name: 'Chernobyl',
                level: 3,
            }),
        ).toBeInTheDocument();

        await act(async () => {
            previousRequest.resolve(
                mockRankingResponse(),
            );
        });

        expect(
            screen.getByRole('heading', {
                name: 'Chernobyl',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('heading', {
                name: 'Breaking Bad',
                level: 3,
            }),
        ).not.toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Best Miniseries',
            }),
        ).toBeInTheDocument();
    });

    it('APP-36: ignores a stale failed response', async () => {
        const user = userEvent.setup();
        const previousRequest = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            previousRequest.promise,
        );

        render(<App />, { wrapper: RankingsRouter });

        getRanking.mockResolvedValueOnce(
            mockRankingResponse({
                ranking: 'koreanDramas',
            }),
        );

        await user.click(
            getButton('Korean Dramas'),
        );

        await screen.findByRole('heading', {
            name: 'Korean Dramas',
        });

        await act(async () => {
            previousRequest.reject(
                new Error('Old request failed'),
            );
        });

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Korean Dramas',
            }),
        ).toBeInTheDocument();

        expect(
            queryRankingList(),
        ).toBeInTheDocument();
    });

    it('APP-37: does not display an error for an aborted request', async () => {
        const user = userEvent.setup();

        getRanking.mockImplementationOnce(
            (_ranking, { signal }) => {
                return new Promise((_resolve, reject) => {
                    signal.addEventListener(
                        'abort',
                        () => {
                            reject(
                                new DOMException(
                                    'The operation was aborted.',
                                    'AbortError',
                                ),
                            );
                        },
                        { once: true },
                    );
                });
            },
        );

        render(<App />, { wrapper: RankingsRouter });

        const currentRequest = createDeferredPromise();

        getRanking.mockReturnValueOnce(
            currentRequest.promise,
        );

        await user.click(
            getButton('New Releases'),
        );

        expect(
            getLoadingState(),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        await act(async () => {
            currentRequest.resolve(
                mockRankingResponse({
                    ranking: 'newReleases',
                }),
            );
        });

        expect(
            screen.getByRole('heading', {
                name: 'New Releases',
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();
    });

    it('APP-38: preserves the latest ranking during rapid category changes', async () => {
        const user = userEvent.setup();

        const firstRequest = createDeferredPromise();
        const secondRequest = createDeferredPromise();
        const thirdRequest = createDeferredPromise();

        getRanking
            .mockReturnValueOnce(firstRequest.promise)
            .mockReturnValueOnce(secondRequest.promise)
            .mockReturnValueOnce(thirdRequest.promise);

        render(<App />, { wrapper: RankingsRouter });

        await user.click(
            getButton('New Releases'),
        );

        await user.click(
            getButton('Best Miniseries'),
        );

        expect(getRanking).toHaveBeenCalledTimes(3);

        expectRankingRequest('bestMiniseries', 0);

        const firstSignal =
            getRanking.mock.calls[0][1].signal;

        const secondSignal =
            getRanking.mock.calls[1][1].signal;

        const thirdSignal =
            getRanking.mock.calls[2][1].signal;

        expect(firstSignal.aborted).toBe(true);
        expect(secondSignal.aborted).toBe(true);
        expect(thirdSignal.aborted).toBe(false);

        await act(async () => {
            thirdRequest.resolve(
                mockRankingResponse({
                    ranking: 'bestMiniseries',

                    items: [
                        createRankingItem({
                            id: '3',
                            primary_title: 'Chernobyl',
                        }),
                    ],
                }),
            );
        });

        await act(async () => {
            secondRequest.resolve(
                mockRankingResponse({
                    ranking: 'newReleases',

                    items: [
                        createRankingItem({
                            id: '2',
                            primary_title: 'The Wire',
                        }),
                    ],
                }),
            );
        });

        await act(async () => {
            firstRequest.resolve(
                mockRankingResponse(),
            );
        });

        expect(
            screen.getByRole('heading', {
                name: 'Chernobyl',
                level: 3,
            }),
        ).toBeInTheDocument();

        expect(
            screen.queryByRole('heading', {
                name: 'The Wire',
                level: 3,
            }),
        ).not.toBeInTheDocument();

        expect(
            screen.queryByRole('heading', {
                name: 'Breaking Bad',
                level: 3,
            }),
        ).not.toBeInTheDocument();

        expect(
            screen.getByRole('heading', {
                name: 'Best Miniseries',
            }),
        ).toBeInTheDocument();

        expect(
            getButton('Best Miniseries'),
        ).toHaveAttribute('aria-pressed', 'true');

        expect(
            screen.queryByRole('alert'),
        ).not.toBeInTheDocument();

        expect(
            queryLoadingState(),
        ).not.toBeInTheDocument();
    });
});