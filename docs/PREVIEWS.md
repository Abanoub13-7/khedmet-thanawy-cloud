# How to show a change to the owner before it is on production

There is no preview deployment for a pull request on this project, and it takes two separate
facts to explain, because solving the first lands you on the second.

**1. Branch deploys are off.** `vercel.json` sets `git.deploymentEnabled` to `false` for `*` and
`**`, and `true` only for `main` and `staging`. So pushing a branch other than those two produces
no deployment at all: there is no preview host to open, and therefore nothing for a vault fill to
land on.

**2. The one branch that does deploy is behind Vercel Authentication.** Push the same commit to
`staging` and it deploys to `khedmet-thanawy-staging.vercel.app`, but a plain fetch gets a 302 to
"Protected by Vercel Authentication". Only a browser holding the Vercel account's session gets
through. The cloud browser's saved profile does; a local headless browser does not.

**3. Even then, the app's own login refuses the saved password there.** The vault entries for
this app are limited to `khedmet-thanawy-cloud.vercel.app`, the production host. On the staging
host the password fill returns `site_not_allowed` with an `approval_url`, so a person has to tap
once before the page can be signed into.

So "show him before production" means: push to `staging`, open the deployment in the cloud
browser, attempt the fill, and send the approval link with the screenshots it will produce.

## What this costs

Each push to `staging` is a deploy against the project's daily limit, and the approval is a
person's tap. Do both once, at the end, on the finished change, not per commit.

## What does not need any of this

The computed-style sweep and the DOM measurements do not need a session, because they drive
`window.go(view)` and the page's own render function directly. `KT_SEED_STUDENTS` in
`tools/css-split/sweep.mjs` seeds synthetic members so the students page measures something.
What they cannot give you is a picture of the app as a person meets it.
