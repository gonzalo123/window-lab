import { useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { Chat } from "./Chat";
import { Viewer } from "./Viewer";
import "./style.css";

function App() {
	const [secret, setSecret] = useState("");
	const [paired, setPaired] = useState(false);
	const [error, setError] = useState("");
	const onPair = useCallback((ok: boolean) => {
		setPaired(ok);
		if (!ok) {
			setSecret("");
			setError("Connection closed. Pair again.");
		}
	}, []);
	return (
		<main>
			<header className="flex flex-wrap gap-4 items-center justify-between">
				<div className="flex gap-3 items-center">
					<div className="mark" aria-hidden="true" />
					<div>
						<h1>WINDOW LAB</h1>
						<p>desktop agent · amazon bedrock</p>
					</div>
				</div>
				{paired ? (
					<span className="live">
						<i className="dot" />
						Paired · local
					</span>
				) : (
					<form
						className="pair flex gap-2 items-center flex-wrap"
						onSubmit={(e) => {
							e.preventDefault();
							const input = e.currentTarget.elements.namedItem(
								"code",
							) as HTMLInputElement;
							setSecret(input.value.trim());
							input.value = "";
							setError("");
						}}
					>
						<span role="alert">{error}</span>
						<input
							type="password"
							name="code"
							autoComplete="off"
							placeholder="Web pairing code"
							aria-label="Web pairing code"
							required
						/>
						<button disabled={!!secret} className="primary" type="submit">
							Pair
						</button>
					</form>
				)}
			</header>
			<div className="workspace">
				<Chat secret={secret} paired={paired} />
				<Viewer secret={secret} onPair={onPair} />
			</div>
			<aside className="flex flex-wrap justify-between gap-2">
				<span>
					Use test data only. Task images and recent chat history go to Amazon
					Bedrock.
				</span>
				<span>
					Local stop <kbd>Ctrl</kbd> +{" "}
					<kbd>{/Mac/.test(navigator.platform) ? "Option" : "Alt"}</kbd> +{" "}
					<kbd>X</kbd>
				</span>
			</aside>
		</main>
	);
}
const root = document.getElementById("root");
if (root) createRoot(root).render(<App />);
