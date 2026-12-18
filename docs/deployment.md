# Production Deployment

The production image serves the built Vite application and Express API from one origin. Place it behind a TLS-terminating reverse proxy and keep the container port private to that proxy.

## Required configuration

Set these values in a deployment secret store or a protected environment file; never bake them into the image:

- `NODE_ENV=production`
- `MONGODB_URI` pointing to a MongoDB replica set with TLS enabled and a least-privilege application user
- `MONGODB_DB_NAME`
- `AUTH_SECRET` with at least 32 unique random characters; keep it stable because it also protects encrypted registration keys
- `WEB_ORIGIN` set to the exact public HTTPS origin, for example `https://scholarships.example.edu`
- `TRUST_PROXY` set to the number of trusted reverse-proxy hops, if a proxy is used
- Replace the example bootstrap email/password before the one-time Host Admin setup, then remove both bootstrap values.

Production startup rejects a non-HTTPS `WEB_ORIGIN` and the example `AUTH_SECRET`. The application health endpoint is `GET /api/v1/health`; it returns success only when MongoDB is connected.

## Build and start

From the project directory:

```powershell
docker build -t eca-svms:latest .
docker run --rm --env-file .env eca-svms:latest node apps/api/dist/scripts/bootstrap-admin.js
docker run -d --name eca-svms --restart unless-stopped --env-file .env -p 127.0.0.1:4000:4000 eca-svms:latest
```

The first command creates the initial Host Admin account and must be run only once. Remove `BOOTSTRAP_ADMIN_PASSWORD` from the protected environment after setup. Configure the reverse proxy to serve the public HTTPS origin and forward requests to `127.0.0.1:4000`; both page routes and `/api/v1/*` use that origin.

Before going live, restrict network access to MongoDB, enable Atlas backups, test a restore, and verify that the container health check is passing. Do not expose port 4000 directly to the public internet.

## Continuous integration

The GitHub Actions workflow runs lint, API and web builds, integration tests against a temporary MongoDB replica set, and a Docker image build for pushes and pull requests. It validates the image but does not publish or deploy it; deployment credentials and target infrastructure must be configured by the operator.
