# Try a fresh Strivon installation

From this repository checkout, run:

```sh
bash scripts/try-strivon.sh
```

The host needs Docker Engine/Desktop and Docker Compose v2.24.4+. The installer builds the real application, generates private database/webhook/encryption/bootstrap secrets, runs migrations, starts the web and worker services, waits for readiness and prints a private setup link on **http://localhost:7334**.

Open the complete printed URL to create the owner account. The browser then guides you through GitHub App verification, provider/model testing and repository selection. Setup progress is saved. Once setup is complete, the worker loads the encrypted settings and activates without host-side key configuration. The dashboard, reviews, findings, repositories and activity pages read actual stored data; fresh installations show empty states.

See [the installation guide](install.md) for GitHub permissions, supported providers, domains and the production command. The local trial binds to loopback and does not run the HTTPS proxy. Domains saved in the trial need an existing external proxy; the UI reports that managed HTTPS is off.

## Isolation and repeat runs

The trial uses Compose project `strivon-trial`, labelled database/network resources, and private `.strivon-trial/` state. It does not consume `.env`, production `.strivon/` state or the normal installation's database. Repeating the command retains its credentials and database. Existing unowned resources or unsafe symlinks are refused.

```sh
bash scripts/try-strivon.sh start --port 7335
bash scripts/try-strivon.sh status
bash scripts/try-strivon.sh logs
bash scripts/try-strivon.sh stop
```

The selected port is remembered. An optional `STRIVON_TRIAL_PROJECT` can select a name starting with `strivon-trial-` before first use. `stop` keeps data. To deliberately delete only this checkout's trial resources:

```sh
bash scripts/try-strivon.sh reset --yes
```

Reset does not prune Docker or remove other installations. Extra files or symlinks are retained for inspection. Preserve the private secrets directory together with the database if you need to recover the trial.

## Remote evaluation

For a private trial on a VM, forward the local port from your laptop:

```sh
ssh -N -L 7334:127.0.0.1:7334 USER@VM
```

Open the installer's localhost setup link while the tunnel runs. For direct server-IP access and bundled HTTPS, use `bash scripts/install.sh` instead.
