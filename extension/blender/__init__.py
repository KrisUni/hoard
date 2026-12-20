"""Hoard for Blender (Canvas 1.22): board status for the open .blend, drafts, board cameras and 3D review proposals.

Blender works the same without Hoard running. The extension never saves the .blend, never approves anything
and never changes an object in place: drafts and cameras go to the board for a person to add, and proposals
appear as separate wireframe copies.
"""

from . import ui


def register():
    ui.register()


def unregister():
    ui.unregister()
