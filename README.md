# Veyra (Appwrite)
1. Create an Appwrite project. Copy its API endpoint and project ID.
2. Create a server API key with all Auth, Database and Storage scopes, including sessions.write.
3. Under Platforms add a Web app with hostname `localhost` (and your deployed hostname).
4. Copy `.env.example` to `.env` and fill it in.
5. `npm install`, `npm run setup` (creates tables, indexes, bucket, World Chat), `npm start`.

All tables have no client permissions: only this server, using the API key, can read or write them, and it checks every request. Avatars are publicly readable.
Run one server instance. Lists are capped at 100 entries.
