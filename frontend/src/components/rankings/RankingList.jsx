import RankingItem from './RankingItem.jsx';

import './RankingList.css';

function RankingList({ items, preferOriginalTitle = false }) {
    return (
        <ol
            className="ranking-list"
            role="list"
            aria-label="TV series ranking"
        >
            {items.map((item) => (
                <RankingItem
                    key={item.id ?? item.rank}
                    item={item}
                    preferOriginalTitle={preferOriginalTitle}
                />
            ))}
        </ol>
    );
}

export default RankingList;
