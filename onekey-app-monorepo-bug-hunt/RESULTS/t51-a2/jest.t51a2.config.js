// TEMPORARY t51-a2 jest config: repo config + algosdk ESM transform, no html reporter
const base = require('./jest.config');

module.exports = async () => {
  const config = await base();
  config.transformIgnorePatterns = config.transformIgnorePatterns.map((p) =>
    p.replace('(?!(@onekeyfe/zcash-keys|', '(?!(algosdk|@onekeyfe/zcash-keys|'),
  );
  config.reporters = ['default'];
  return config;
};
