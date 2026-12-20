"""Unreal runs every init_unreal.py on its Python path at editor start. This one adds the Hoard menu.
Put the folder that holds this file on the path (UE_PYTHONPATH, or Project Settings, Python, Additional Paths)."""
import unreal

try:
    import hoard_unreal.editor as hoard_editor
    hoard_editor.register_menu()
except Exception as error:  # never stop the editor from starting
    unreal.log_warning(f"Hoard: the menu was not added ({error}).")
