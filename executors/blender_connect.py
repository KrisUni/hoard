"""Run by Connections, Blender, Connect in the user's own Blender profile: install the extension, save its code, say hello."""
import importlib
import os
import sys

import bpy

ADDON = "bl_ext.user_default.hoard"
package, code = sys.argv[-1], os.environ["HOARD_PAIRING"]

bpy.ops.extensions.package_install_files(filepath=package, repo="user_default", enable_on_install=True, overwrite=True)
bpy.context.preferences.addons[ADDON].preferences.code = code
bpy.ops.wm.save_userpref()
importlib.import_module(ADDON + ".client").Hoard(code).hello()
