# Local startup · macOS

Start each terminal at the repository root.

## 1. Backend

```sh
export AWS_PROFILE=sandbox
export AWS_REGION=eu-central-1
export MODEL_ID=eu.anthropic.claude-sonnet-5-5
python3 run.py
```

Keep the **Web** and **Desktop** pairing codes handy.

## 2. Frontend

```sh
cd frontend
pnpm install --frozen-lockfile
pnpm dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173) and enter the **Web** code.

## 3. Desktop

```sh
cd desktop
ALLOWED_APPS=Calculator,TextEdit,Safari cargo run --release --locked
```

Paste the **Desktop** code from terminal 1. Input is hidden. No window needs to be open: the agent opens the allowed applications itself.
If permissions are missing, run `cargo run --release --locked -- --permissions` in `desktop` and restart the terminal.

## 4. Run and stop

Choose **Background** on macOS and send “Open the calculator and add 5 plus 4. Click the buttons. Read the result from the display.”

Keep the target open on this desktop. Other windows can cover it. Use disposable data only. **Control** requires foreground focus.

**Control + Option + X** stops the desktop client. Use **Ctrl+C** in each terminal to shut everything down.
