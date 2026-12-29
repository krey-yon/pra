// Executes the ACTUAL react-native URL polyfill source (the one installed as
// global URL on native by Libraries/Core/setUpXHR.js:35) and compares it with
// the WHATWG URL available in the browser engines.
const fs = require('fs');
const path = require('path');

const repo = '/Users/vikas/dev/project/pra/onekey-app-monorepo-verify/src';
const source = fs.readFileSync(
  path.join(repo, 'node_modules/react-native/Libraries/Blob/URL.js'),
  'utf8',
);

const flowRemoveTypes = require(path.join(
  repo,
  'node_modules/flow-remove-types',
));
const stripped = flowRemoveTypes(source, { all: true }).toString();

const swc = require(path.join(repo, 'node_modules/@swc/core'));
const { code } = swc.transformSync(stripped, {
  filename: 'URL.js',
  jsc: { parser: { syntax: 'ecmascript' }, target: 'es2019' },
  module: { type: 'commonjs' },
});

const moduleObj = { exports: {} };
const requireShim = (id) => {
  if (id === './NativeBlobModule') {
    return { getConstants: () => ({}) };
  }
  return {};
};
// eslint-disable-next-line no-new-func
new Function('require', 'module', 'exports', code)(
  requireShim,
  moduleObj,
  moduleObj.exports,
);

const RNURL = moduleObj.exports.URL;
const cases = [
  'https://evil.com/#@app.uniswap.org',
  'https://xn--80ak6aa92e.com/#@app.uniswap.org',
  'https://evil.com/?x=@app.uniswap.org',
];
let failed = false;
for (const input of cases) {
  const rn = new RNURL(input).hostname;
  const whatwg = new URL(input).hostname;
  const spoofed = rn !== whatwg;
  failed = failed || spoofed;
  console.log(
    `${spoofed ? 'SPOOF' : 'ok   '}  ${input}\n        RN polyfill: ${rn}\n        WHATWG     : ${whatwg}`,
  );
}
process.exitCode = failed ? 0 : 1;
