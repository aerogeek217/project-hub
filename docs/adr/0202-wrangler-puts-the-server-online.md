# 0202 · Wrangler puts the server online

Accepted for B107 and PH-24.

**Problem.** The light server has to get to Cloudflare, by hand and from a tag. That needs a tool that signs in, and the server needs an address.

**What the owner decided on 27 December 2026.**

- Cloudflare's own tool, wrangler, is added to this repository.
- The server gets a name under the owner's own domain, not Cloudflare's free address.

**Decision.**

- **`wrangler` 4.177.0 is a pinned development package.** It uses the versions of workerd and esbuild that are here already. Nothing of it goes into the app or the server. The owner signs in through the browser, and the key stays in the system's keychain, so no script ever has it.
- **Only a person deploys,** with `apps/hosting/hub.mjs`, which checks that the tag is what goes up. No workflow and no agent does.
- **The stores are named under `exports`.** A server can't go back from that to `migrations`. Marking a class as deleted there deletes what is stored in it.
- **A new version counts at once,** also for projects in use. The server is made to be stopped at any moment.
- **An own address is asked for twice,** as a custom domain and as a route. Otherwise another Worker with a route for every name of the domain would get the server's requests.
- **The server is public on Cloudflare,** also where the account puts Cloudflare's own sign-in page in front of all Workers. Hub and agents can't get past that page. The exception is for this one Worker, and the owner makes it.

**Not chosen.** Cloudflare's API without a tool, because a script would have to hold the owner's key. `cf`, their new tool, because its first full version is from this month and it needs more rights. An address under `workers.dev`, because nothing can be blocked there before it counts against the day's free limit.

**What it costs.** 59 more development packages to keep up to date. The name of the server becomes public, because certificates are listed publicly, so it must not be the only thing that protects it.

**Security.** No new way into Hub or the server. What protects it is its own check of each key and signature, which comes before anything else. The address isn't in this repository. **Going back:** remove the package. The server that is online stays as it is.
