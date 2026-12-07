import { useEffect } from 'react';

import './PageHeader.css';

function PageHeader({
    section,
    title,
    documentTitle = `${title} | Watchlist.pl`,
    tagline,
    description,
    headingRef,
    accent = true,
}) {
    useEffect(() => {
        document.title = documentTitle;
    }, [documentTitle]);

    return (
        <header className="page-header">
            {section && (
                <span className="page-header-section">
                    {section}
                </span>
            )}

            <h1
                className="page-header-title"
                data-accent={accent || undefined}
                ref={headingRef}
                tabIndex={headingRef ? -1 : undefined}
            >
                {title}
            </h1>

            {tagline && <p className="page-header-tagline">{tagline}</p>}

            {description && (
                <p className="page-header-description">
                    {description}
                </p>
            )}
        </header>
    );
}

export default PageHeader;
