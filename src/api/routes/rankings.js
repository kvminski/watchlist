import { Router } from 'express';

import {
    RANKING_ALGORITHM_VERSION,
    RANKING_PRESETS,
} from '../../ranking/config.js';

import { getRanking } from '../../ranking/queries.js';
import { ApiError } from '../errors.js';

import { enrichRanking } from "../queries/ranking-metadata.js";

const router = Router();

function parseIntegerParameter(value, name, defaultValue) {
    if (value === undefined) {
        return defaultValue;
    }

    if (typeof value !== 'string' || !/^\d+$/.test(value)) {
        throw new ApiError(
            400,
            'INVALID_PARAMETERS',
            `${name} must be a non-negative integer.`,
        );
    }

    const number = Number(value);

    if (!Number.isSafeInteger(number)) {
        throw new ApiError(
            400,
            'INVALID_PARAMETERS',
            `${name} must be a safe integer.`,
        );
    }

    return number;
}

router.get('/', (req, res) => {
    const rankings = Object.entries(RANKING_PRESETS).map(
        ([id, preset]) => ({
            id,
            minVotes: preset.minVotes,
            minSeasons: preset.minSeasons,
            titleType: preset.titleType,
            sortBy: preset.sortBy,
            ...(preset.cap === undefined ? {} : { cap: preset.cap }),
            ...(preset.calendarRule === undefined ? {} : { calendarRule: preset.calendarRule }),
        }),
    );

    res.status(200).json({
        algorithmVersion: RANKING_ALGORITHM_VERSION,
        rankings,
    });
});

router.get('/:ranking', async (req, res) => {
    const { ranking } = req.params;

    if (!Object.hasOwn(RANKING_PRESETS, ranking)) {
        throw new ApiError(
            404,
            'RANKING_NOT_FOUND',
            `Unknown ranking: ${ranking}.`,
        );
    }

    const limit = parseIntegerParameter(
        req.query.limit,
        'limit',
        50,
    );

    const offset = parseIntegerParameter(
        req.query.offset,
        'offset',
        0,
    );

    if (limit < 1 || limit > 200) {
        throw new ApiError(
            400,
            'INVALID_PARAMETERS',
            'limit must be an integer between 1 and 200.',
        );
    }

    const result = await getRanking(ranking, {
        limit,
        offset,
    });

    const enriched = await enrichRanking(result);

    return res.status(200).json(enriched);
});

export default router;