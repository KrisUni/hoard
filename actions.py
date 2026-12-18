"""Legacy action history is read-only. Source-changing operations are retired."""
import json


def load(cfg):
    """Read historical actions without changing or replaying them."""
    try:
        return json.loads(cfg.file("actions.json").read_text())
    except (OSError, ValueError):
        return []


def _retired(*args, **kwargs):
    raise PermissionError("Source operations are disabled. Organize assets in Hoard instead.")


queue = update = cancel = clear_finished = delete_items = delete_folder = apply_files = _retired
trash_path = _drop_empty = _retired
