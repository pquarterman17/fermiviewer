"""`python -m fermiviewer` — used by the Tauri shell to spawn the
server as a directly-killable process (no launcher-exe indirection)."""

from fermiviewer.shell_channel import claim_from_argv

# --shell-channel stdio: take stdin/stdout for the shell's protocol before the
# server (and everything it imports) can print to them.
claim_from_argv()

from fermiviewer.server import main  # noqa: E402

if __name__ == "__main__":
    main()
