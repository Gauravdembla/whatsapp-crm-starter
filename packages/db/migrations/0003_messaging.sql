-- Messaging engine additions: per-connection daily send counters (daily_limit guard).
CREATE TABLE "connection_daily_counts" (
	"connection_id" uuid NOT NULL REFERENCES "whatsapp_connections"("id") ON DELETE cascade,
	"day" date NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connection_daily_counts_pk" PRIMARY KEY("connection_id","day")
);
