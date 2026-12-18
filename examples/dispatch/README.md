# Dispatch · a warehouse incident

[Open the store](http://127.0.0.1:4187/) · [Inspect Iris](http://127.0.0.1:4188/)

The order service accepts five sample orders. The warehouse commits a stock reservation for
one order and loses its AMQP connection before updating the order or acknowledging delivery.
RabbitMQ redelivers the actual message. A second insert violates the PostgreSQL primary key
and the consumer rejects the message. The other orders can still move to packing.

The disconnect is deliberate. The database error, message redelivery, dead letter and AI
investigation happen in the running services. The monitor checks RabbitMQ through the order
service, matches a pending order to a reservation, and calls the Iris SDK's notify method.
Iris receives a queue alert. Its tools read the database, service logs and queue counts,
then insert a ticket. The model chooses the diagnosis, priority, owner and recommendation.

A second Iris agent, **warehouse-engineer**, claims the warehouse ticket. It supplies the
two parameterized SQL statements for a prepared worker and requests tests, rollout, dead-letter
recovery and an audit. A host controller runs fixed commands. The specialist has no shell or
Docker socket. Its test project reproduces the original conflict, exercises repeated delivery,
creates a fresh order and checks that mismatched quantities or SKUs cannot unlock an order.

Only warehouse is replaced. Recovery republishes the original order ID after checking the
dead letter. Closure requires the original reservation timestamp, PostgreSQL row identity,
quantity and SKU, a ready order, replay evidence and empty queues.

## Inspect a running lab

1. Expand **PostgreSQL rows** and compare the order with its reservation. The row timestamp
   precedes the log entry that confirms the commit.
2. Follow the same message ID through both attempts. Inspect the ticket and expand each
   **Agent operation**. The ticket is a record of the investigation at that time.
3. Select **Place test order** to send one ordinary order through the system. Look for the new
   reservation, then follow the Dispatch heading back to the incident. No second model run occurs.
4. In Observer, open the run and inspect the inputs and results. The triage agent cannot deploy.
   Select the specialist to inspect its patch, test result, deployment and verification.

From this directory, verify against all three sources independently:

```sh
./check.sh
docker compose logs warehouse
docker compose exec db psql -U postgres -d store -c 'TABLE tickets'
docker compose exec broker rabbitmqctl list_queues name messages_ready consumers
```

## Start a fresh lab

Use a trusted local checkout with Docker Compose, Bun, curl, OpenSSL and an existing Iris
Claude Code login. From the repository root:

```sh
./examples/dispatch/start.sh
```

The script creates random local service passwords in an ignored .env, builds images,
checks the existing account through the Iris connector and starts the lab. It refuses to
replace a running lab. The provider uses **Claude Opus 5.5** on the signed-in plan.
Synthetic incident data, instructions and tool results are sent to Claude. The provider
mounts just the Iris Claude Code sign-in directory read-only. It has a five-minute lifetime
and a 15-request limit. The script removes that container after each agent run.

Only the gateway publishes ports, both on loopback. The store network is internal.
No container mounts the Docker socket. Business state lives in PostgreSQL and RabbitMQ.
Iris uses its own SQLite event log. Its extension manifest is generated in the image.
There are no incident files or scripted model responses.

This lab is disposable. State lives in memory and is lost when its containers stop.
When finished, remove only this project from the repository root:

```sh
docker compose -f examples/dispatch/compose.yaml down
```

Use `./start.sh --triage-only` from this directory to pause after the first investigation.
Run `./repair.sh` to continue from a single open warehouse ticket. The default `./start.sh`
runs both phases. The incident override deliberately starts the original faulty worker. The
normal warehouse includes the repair. Each new agent run consumes model usage.
