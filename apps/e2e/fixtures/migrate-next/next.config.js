// A minimal Next config so repo-context.detectApp() recognizes this fixture as a Next source app.
// FIXTURE data for the whole-flow `0 migrate` e2e (e-f36) — never a production repo. The migration
// runs only on a temp-dir COPY of this tree (it mutates in place + commits), so the fixture stays pristine.
/** @type {import('next').NextConfig} */
module.exports = {
  reactStrictMode: true,
};
