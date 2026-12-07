import './RankingPagination.css';

const numberFormatter = new Intl.NumberFormat('en-US');

function RankingPagination({
    page,
    pageSize,
    totalCount,
    onPageChange,
    label = 'Ranking pagination',
}) {
    const totalPages = Math.ceil(totalCount / pageSize);

    if (totalCount === 0) {
        return null;
    }

    const firstItem = (page - 1) * pageSize + 1;
    const lastItem = Math.min(page * pageSize, totalCount);

    const isFirstPage = page === 1;
    const isLastPage = page >= totalPages;

    return (
        <nav
            className="ranking-pagination"
            aria-label={label}
        >
            <p className="ranking-pagination-summary">
                Showing {numberFormatter.format(firstItem)}
                {'–'}
                {numberFormatter.format(lastItem)}
                {' of '}
                {numberFormatter.format(totalCount)}
                {' titles'}
            </p>

            <div className="ranking-pagination-controls">
                <button
                    type="button"
                    className="ranking-pagination-button"
                    disabled={isFirstPage}
                    onClick={() => onPageChange(1)}
                >
                    First
                </button>

                <button
                    type="button"
                    className="ranking-pagination-button"
                    disabled={isFirstPage}
                    onClick={() => onPageChange(page - 1)}
                >
                    Previous
                </button>

                <span className="ranking-pagination-page">
                    Page {numberFormatter.format(page)}
                    {' / '}
                    {numberFormatter.format(totalPages)}
                </span>

                <button
                    type="button"
                    className="ranking-pagination-button"
                    disabled={isLastPage}
                    onClick={() => onPageChange(page + 1)}
                >
                    Next
                </button>

                <button
                    type="button"
                    className="ranking-pagination-button"
                    disabled={isLastPage}
                    onClick={() => onPageChange(totalPages)}
                >
                    Last
                </button>
            </div>
        </nav>
    );
}

export default RankingPagination;