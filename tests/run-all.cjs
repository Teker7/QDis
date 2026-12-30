'use strict';

/*
 * Single entry point for the unit/integration tests.
 *
 * They are loaded into one Node process on purpose: the Windows sandbox used
 * for development blocks `node --test` from spawning child test processes, and
 * none of these files need process isolation. The browser CDP test is separate
 * (npm run test:browser) because it needs a running Chrome.
 */

require('./core.test.cjs');
require('./i18n.test.cjs');
require('./i18n-dom.test.cjs');
require('./language.test.cjs');
require('./release.test.cjs');
require('./font.test.cjs');
require('./build.test.cjs');
