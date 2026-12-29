const base = require('./jest.config.js');

module.exports = async () => {
  const cfg = await base();
  cfg.transformIgnorePatterns = cfg.transformIgnorePatterns.map((pattern) =>
    pattern.replace('(?!\(', '(?!(algosdk|'),
  );
  return cfg;
};
