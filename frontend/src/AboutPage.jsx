import GitHubIcon from './components/layout/GitHubIcon.jsx';
import PageHeader from './components/layout/PageHeader.jsx';

import './AboutPage.css';

export default function AboutPage() {
    return (
        <article className="about-page">
            <PageHeader
                title="About Watchlist"
                tagline="No streaming, just discovery."
                description="An independent TV series discovery and software quality assurance project."
            />

            <section className="about-section" aria-labelledby="about-project-heading">
                <h2 id="about-project-heading">The project</h2>
                <div className="about-copy">
                    <p>
                        Watchlist is a personal, non-commercial portfolio project that combines my interest in television
                        with web development and software quality assurance.
                    </p>
                    <p>
                        The goal is to make discovering TV series simple, enjoyable and accessible to everyone,
                        without advertisements, subscriptions or payments.
                    </p>
                </div>
            </section>

            <section className="about-section" aria-labelledby="about-explore-heading">
                <h2 id="about-explore-heading">What you can explore</h2>
                <ul className="about-features" role="list">
                    <li>
                        <svg className="about-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                            <path d="M7 3h10v5a5 5 0 0 1-10 0V3ZM7 5H3v2a4 4 0 0 0 4 4m10-6h4v2a4 4 0 0 1-4 4m-5 2v4m-4 4h8l-1.5-4h-5L8 21Z" />
                        </svg>
                        <h3>Ranked lists</h3>
                        <p>Discover acclaimed TV series across different categories.</p>
                    </li>
                    <li>
                        <svg className="about-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                            <rect x="3" y="7" width="18" height="13" rx="2" />
                            <path d="m8 3 4 4 4-4m1 9v3" />
                        </svg>
                        <h3>Series details</h3>
                        <p>Compare ratings and explore synopses, artwork, country of origin, and language.</p>
                    </li>
                    <li>
                        <svg className="about-feature-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                            strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                            <path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5" />
                        </svg>
                        <h3>Seasons and episodes</h3>
                        <p>Open a season to see its episodes and available details.</p>
                    </li>
                </ul>
            </section>

            <section className="about-section" aria-labelledby="about-discovery-heading">
                <h2 id="about-discovery-heading">Discovery, not streaming</h2>
                <div className="about-copy">
                    <p>
                        Watchlist helps you decide what to watch next. It does not host, stream or provide downloads of TV series.
                    </p>
                </div>
            </section>

            <section className="about-section" aria-labelledby="about-behind-heading">
                <h2 id="about-behind-heading">Behind the project</h2>
                <div className="about-copy">
                    <p>
                        With a background in technical support, I created Watchlist to develop practical skills in software testing,
                        full-stack development and quality assurance.
                    </p>
                    <dl className="about-stack">
                        <dt>Frontend</dt>
                        <dd><span>React</span><span>React Router</span><span>Vite</span></dd>
                        <dt>Backend &amp; data</dt>
                        <dd><span>Node.js</span><span>Express</span><span>PostgreSQL</span></dd>
                        <dt>Quality assurance</dt>
                        <dd><span>Vitest</span><span>React Testing Library</span><span>Node.js test runner</span></dd>
                    </dl>
                    <a className="about-link about-external-link" href="https://github.com/kvminski/watchlist">
                        <GitHubIcon className="about-github-icon" />
                        Explore the source code on GitHub
                        <span aria-hidden="true">↗</span>
                    </a>
                </div>
            </section>

            <section className="about-section" aria-labelledby="about-rankings-heading">
                <h2 id="about-rankings-heading">Rankings &amp; Ratings</h2>
                <div className="about-copy">
                    <p>Watchlist features independently curated ranking lists designed to help you discover television series across different categories.</p>
                    <dl className="about-rating-definitions">
                        <div>
                            <dt>Watchlist Score</dt>
                            <dd>
                                <p>A custom scoring system developed for Watchlist. Ranking positions and scores are maintained independently of current TMDB community ratings and are not automatically recalculated.</p>
                                <p>Watchlist Scores are not limited to the traditional 10-point rating scale.</p>
                            </dd>
                        </div>
                        <div>
                            <dt>TMDB Rating</dt>
                            <dd>Community ratings provided by The Movie Database (TMDB), reflecting user votes for individual series and episodes.</dd>
                        </div>
                    </dl>
                    <p>Watchlist rankings and TMDB ratings are separate measures and may differ. Catalogue information and ratings are refreshed manually when needed.</p>
                </div>
            </section>

            <section className="about-section" aria-labelledby="about-data-heading">
                <h2 id="about-data-heading">Data &amp; Acknowledgements</h2>
                <div className="about-credits">
                    <section className="about-copy" aria-labelledby="tmdb-attribution-heading">
                        <h3 id="tmdb-attribution-heading">The Movie Database (TMDB)</h3>
                        <a className="about-tmdb-logo" href="https://www.themoviedb.org">
                            <img src="/tmdb-logo.svg" alt="The Movie Database (TMDB)" width="168" height="23" />
                        </a>
                        <p>TMDB provides the series, season and episode information, community ratings, vote counts and artwork displayed on Watchlist.</p>
                        <p>A special thank you to the TMDB team and its global community of contributors for making this project possible.</p>
                        <a className="about-link about-external-link" href="https://www.themoviedb.org">
                            Visit themoviedb.org <span aria-hidden="true">↗</span>
                        </a>
                        <p className="about-disclaimer">This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
                    </section>
                    <section className="about-copy about-historical-credit" aria-labelledby="imdb-attribution-heading">
                        <h3 id="imdb-attribution-heading">Historical ranking data</h3>
                        <p>The current Watchlist ranking snapshots and custom scores were originally developed using historical IMDb datasets. IMDb is no longer an active metadata or ratings provider for Watchlist.</p>
                        <p>
                            Information courtesy of IMDb (
                            <a className="about-link" href="https://www.imdb.com">https://www.imdb.com</a>
                            ). Used with permission.
                        </p>
                    </section>
                </div>
            </section>
        </article>
    );
}
