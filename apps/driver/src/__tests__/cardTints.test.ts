import { resolve } from 'node:path';
import { cardTintSuite } from '../../../../tools/vitest/card-tints';

cardTintSuite(resolve(__dirname, '../..'));
