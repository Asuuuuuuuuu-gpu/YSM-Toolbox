// Vite resolves even dormant worker imports. Allow local development against
// the JVM before building the optional offline modules on a fresh checkout.
function missing():never{throw Error('此开发环境缺少共享模块，请运行 node tools/build-shared.mjs')}
export {missing as readPacked,missing as inspectPacked,missing as compilePacked};
