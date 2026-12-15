# Hosted deployment

The existing hosted services were built for a hackathon pilot. This branch removes their prior qualification paths and must be reviewed as a new deployment: verify database migration compatibility, environment variables, Vercel Git connections, worker capacity, portal schema and GitHub App repository selection before promotion.

Current service origins are `https://onleash-pearl.vercel.app`, `https://onleash-api.vercel.app`, and `https://onleash-portal.vercel.app`. Treat these as existing pilot endpoints, not proof that this branch is deployed. Keep API signing and SQL credentials on server projects only.
