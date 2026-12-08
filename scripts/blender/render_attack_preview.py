"""
Render a few attack frames from avatar-attack.glb for quick visual review.

Usage:
  "D:\\blender\\blender.exe" -b ^
    --python scripts/blender/render_attack_preview.py -- ^
    reference/messenger.abeto.co/assets/geometries/avatar/avatar-attack.glb ^
    C:/Users/LENOVO/AppData/Local/Temp/attack_preview

Outputs attack-01.png ... attack-24.png for the selected key frames.
"""

import os
import sys

import bpy
from mathutils import Vector

FRAMES = [1, 5, 8, 10, 13, 18, 24]


def args() -> tuple[str, str]:
    argv = sys.argv
    if "--" in argv:
        values = argv[argv.index("--") + 1 :]
        if len(values) >= 1:
            return values[0], values[1] if len(values) >= 2 else "attack_preview"
    return "avatar-attack.glb", "attack_preview"


def find_armature():
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            return obj
    return None


def main() -> None:
    input_glb, output_dir = args()
    input_glb = os.path.abspath(input_glb)
    output_dir = os.path.abspath(output_dir)
    os.makedirs(output_dir, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=input_glb)

    armature = find_armature()
    if armature is None:
        raise SystemExit("No armature found")
    attack = next((action for action in bpy.data.actions if "attack" in action.name.lower()), None)
    if attack is None:
        raise SystemExit("No attack action found")
    armature.animation_data_create()
    armature.animation_data.action = attack

    scene = bpy.context.scene
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = 512
    scene.render.resolution_y = 512
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"

    # The glTF import is Z-up; look at the chest from a front three-quarter view.
    camera_data = bpy.data.cameras.new("PreviewCamera")
    camera = bpy.data.objects.new("PreviewCamera", camera_data)
    scene.collection.objects.link(camera)
    camera.location = (2.6, 3.6, 1.6)
    target = Vector((0.0, 0.0, 0.95))
    direction = target - camera.location
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    camera_data.lens = 55
    scene.camera = camera

    light_data = bpy.data.lights.new("PreviewSun", type="SUN")
    light_data.energy = 3.0
    light = bpy.data.objects.new("PreviewSun", light_data)
    scene.collection.objects.link(light)
    light.rotation_euler = (0.6, 0.2, 0.8)

    world = bpy.data.worlds.new("PreviewWorld")
    world.use_nodes = True
    world.node_tree.nodes["Background"].inputs[0].default_value = (0.12, 0.14, 0.16, 1)
    scene.world = world

    for frame in FRAMES:
        scene.frame_set(frame)
        scene.render.filepath = os.path.join(output_dir, f"attack-{frame:02d}.png")
        bpy.ops.render.render(write_still=True)
        print(f"rendered frame {frame} -> {scene.render.filepath}")

    print(f"Preview frames in {output_dir}")


if __name__ == "__main__":
    main()
