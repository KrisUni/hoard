"""Retired executor. Source assets are read-only."""
def run(*args, **kwargs):
    raise PermissionError("Source operations are disabled. Organize assets in Hoard instead.")


if __name__ == "__main__":
    raise SystemExit("This executor is retired. Source assets are read-only.")
