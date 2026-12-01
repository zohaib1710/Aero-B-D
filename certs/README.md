# Supabase database certificate

`supabase-root-2021.crt` is the public Supabase Root 2021 CA already verified against this application's configured Supabase database. It contains no private key or credentials. Its validity ends on 26 April 2031.

The backend uses it by default for verified TLS connections to Supabase database/pooler hosts. An explicit `DATABASE_CA_CERT` PEM value can override it when another CA is required. Other database hosts retain Node's normal trust store unless an explicit CA is configured.

The certificate is packaged in Vercel functions and release archives. Do not put private keys, database exports or environment files here.
