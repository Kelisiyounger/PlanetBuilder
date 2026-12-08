"""
Create an attack action for the Messenger avatar in Blender and export a GLB.

Input:  avatar-reference.glb  (exported from /tools/avatar-export in the app)
Output: avatar-attack.glb     (imported by the walk rig as the attack clip)

Usage, from the repository root:

  "D:\\blender\\blender.exe" -b ^
    --python scripts/blender/attack_animation.py -- ^
    reference/messenger.abeto.co/assets/geometries/avatar/avatar-reference.glb ^
    reference/messenger.abeto.co/assets/geometries/avatar/avatar-attack.glb

The script first evaluates the imported `idle` action and keys that pose onto
every bone at frame 1, so the rest of the body keeps its natural idle stance
instead of snapping to the bind pose during the attack. The punch is layered on
top of that base with anticipation, impact, recoil and recovery keys.

Bone layout (22 bones):
  0 hips, 1-5 spine/chest/neck,
  6/7/8/9 right shoulder / upper arm / forearm / hand,
  10/11/12/13 left arm,
  14-17 right leg, 18-21 left leg.
Tune CURVES and rerun to change the motion.
"""

import math
import os
import sys

import bpy
from mathutils import Quaternion

INPUT_GLB = os.path.join(
    "reference",
    "messenger.abeto.co",
    "assets",
    "geometries",
    "avatar",
    "avatar-reference.glb",
)
OUTPUT_GLB = os.path.join(
    "reference",
    "messenger.abeto.co",
    "assets",
    "geometries",
    "avatar",
    "avatar-attack.glb",
)

FPS = 24
# anticipation, coil, strike, impact hold, recoil, follow-through, recovery
FRAMES = [1, 5, 8, 10, 13, 18, 24]

# bone index -> list of (local axis, angle at each key frame in radians).
# Angles are offsets relative to the idle pose. Multiple axes per bone are
# composed in order, which is what gives the punch a torso-driven hook instead
# of a loose arm swing.
CURVES = {
    0: [  # hips: coil away, then drive the whole body through the punch
        ((0.0, 1.0, 0.0), [0.0, -0.28, 0.55, 0.66, 0.36, 0.10, 0.0]),
        ((1.0, 0.0, 0.0), [0.0, 0.10, -0.16, -0.18, -0.05, 0.0, 0.0]),
    ],
    2: [  # lower spine follows the hips
        ((0.0, 1.0, 0.0), [0.0, -0.22, 0.55, 0.66, 0.32, 0.08, 0.0]),
        ((1.0, 0.0, 0.0), [0.0, 0.08, -0.13, -0.15, -0.04, 0.0, 0.0]),
    ],
    3: [  # chest: the main rotational engine of the hook
        ((0.0, 1.0, 0.0), [0.0, -0.35, 0.80, 0.92, 0.42, 0.12, 0.0]),
        ((1.0, 0.0, 0.0), [0.0, 0.12, -0.22, -0.24, -0.06, 0.0, 0.0]),
        ((0.0, 0.0, 1.0), [0.0, 0.06, -0.12, -0.14, -0.04, 0.0, 0.0]),
    ],
    4: [  # neck/head stays on target while the torso rotates
        ((0.0, 1.0, 0.0), [0.0, 0.12, -0.30, -0.34, -0.12, 0.0, 0.0]),
        ((1.0, 0.0, 0.0), [0.0, 0.04, -0.08, -0.09, -0.02, 0.0, 0.0]),
    ],
    6: [  # right shoulder: pull back, then punch through
        ((0.0, 0.0, 1.0), [0.0, 0.55, -1.25, -1.15, -0.40, -0.10, 0.0]),
        ((1.0, 0.0, 0.0), [0.0, -0.22, 0.45, 0.42, 0.12, 0.0, 0.0]),
    ],
    7: [  # right upper arm
        ((1.0, 0.0, 0.0), [0.0, -0.85, 1.30, 1.20, 0.35, 0.05, 0.0]),
        ((0.0, 0.0, 1.0), [0.0, 0.20, -0.45, -0.38, -0.10, 0.0, 0.0]),
    ],
    8: [  # right forearm: bent on the coil, extends into the strike
        ((1.0, 0.0, 0.0), [0.0, -1.45, 0.15, 0.20, 0.95, 0.20, 0.0]),
    ],
    9: [  # right hand snaps at the end
        ((1.0, 0.0, 0.0), [0.0, -0.30, 0.22, 0.22, 0.42, 0.08, 0.0]),
    ],
    10: [  # left shoulder/arm: guard up, then pull back as counterweight
        ((0.0, 0.0, 1.0), [0.0, 0.22, -0.35, -0.32, -0.10, 0.0, 0.0]),
    ],
    11: [
        ((1.0, 0.0, 0.0), [0.0, -0.35, 0.55, 0.50, 0.20, 0.0, 0.0]),
        ((0.0, 0.0, 1.0), [0.0, 0.20, -0.25, -0.22, -0.06, 0.0, 0.0]),
    ],
    12: [  # left forearm keeps a bent guard
        ((1.0, 0.0, 0.0), [0.0, -0.90, -1.00, -0.95, -0.55, -0.15, 0.0]),
    ],
    14: [  # right thigh steps/plants
        ((1.0, 0.0, 0.0), [0.0, -0.14, 0.30, 0.32, 0.12, 0.0, 0.0]),
        ((0.0, 0.0, 1.0), [0.0, 0.06, -0.12, -0.12, -0.04, 0.0, 0.0]),
    ],
    15: [  # right shin counters the thigh
        ((1.0, 0.0, 0.0), [0.0, 0.08, -0.18, -0.20, -0.06, 0.0, 0.0]),
    ],
    18: [  # left/back leg drives the weight transfer
        ((1.0, 0.0, 0.0), [0.0, 0.12, -0.24, -0.26, -0.08, 0.0, 0.0]),
        ((0.0, 0.0, 1.0), [0.0, -0.05, 0.10, 0.10, 0.03, 0.0, 0.0]),
    ],
    19: [
        ((1.0, 0.0, 0.0), [0.0, -0.06, 0.14, 0.15, 0.05, 0.0, 0.0]),
    ],
}


def script_args() -> tuple[str, str]:
    argv = sys.argv
    if "--" in argv:
        args = argv[argv.index("--") + 1 :]
        if len(args) >= 1:
            return args[0], args[1] if len(args) >= 2 else OUTPUT_GLB
    return INPUT_GLB, OUTPUT_GLB


def find_armature() -> bpy.types.Object | None:
    for obj in bpy.data.objects:
        if obj.type == "ARMATURE":
            return obj
    return None


def pose_bone(armature: bpy.types.Object, index: int):
    by_name = armature.pose.bones.get(f"bone_{index}")
    if by_name:
        return by_name
    if index < len(armature.pose.bones):
        return armature.pose.bones[index]
    return None


def capture_idle_pose(armature: bpy.types.Object, scene: bpy.types.Scene):
    """Evaluate the imported idle action at frame 1 and snapshot every bone."""
    idle = None
    for action in bpy.data.actions:
        if "idle" in action.name.lower():
            idle = action
            break
    if idle is not None:
        try:
            armature.animation_data.action = idle
            scene.frame_set(FRAMES[0])
            bpy.context.view_layer.update()
            print(f"Using idle action '{idle.name}' as the base pose")
        except Exception as error:
            print(f"Could not evaluate idle action: {error}")

    pose = {}
    for bone in armature.pose.bones:
        pose[bone.name] = (
            bone.location.copy(),
            bone.rotation_quaternion.copy(),
            bone.scale.copy(),
        )
    return pose


def key_pose(bone, frame: int, location=None, rotation=None, scale=None) -> None:
    if location is not None:
        bone.location = location
        bone.keyframe_insert(data_path="location", frame=frame)
    if rotation is not None:
        bone.rotation_quaternion = rotation
        bone.keyframe_insert(data_path="rotation_quaternion", frame=frame)
    if scale is not None:
        bone.scale = scale
        bone.keyframe_insert(data_path="scale", frame=frame)


def main() -> None:
    input_glb, output_glb = script_args()
    input_glb = os.path.abspath(input_glb)
    output_glb = os.path.abspath(output_glb)

    if not os.path.exists(input_glb):
        raise SystemExit(f"Input GLB not found: {input_glb}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=input_glb)

    armature = find_armature()
    if armature is None:
        raise SystemExit("No armature found in the imported GLB")

    print("Bones:")
    for index, bone in enumerate(armature.pose.bones):
        head = bone.head
        print(f"  {index:2d} {bone.name:12s} head=({head.x:.3f}, {head.y:.3f}, {head.z:.3f})")

    scene = bpy.context.scene
    scene.render.fps = FPS
    scene.frame_start = FRAMES[0]
    scene.frame_end = FRAMES[-1]

    bpy.context.view_layer.objects.active = armature
    armature.select_set(True)
    armature.animation_data_create()

    # Snapshot the idle stance before creating the attack action.
    base_pose = capture_idle_pose(armature, scene)

    action = bpy.data.actions.new("attack")
    armature.animation_data.action = action

    # Hold the idle stance on every bone for the whole attack. The exporter
    # samples these channels, so unkeyed bones no longer fall back to bind pose.
    for bone in armature.pose.bones:
        location, rotation, scale = base_pose[bone.name]
        key_pose(bone, FRAMES[0], location, rotation, scale)

    # Layer the punch offsets on top of each bone's idle rotation.
    for index, rotations in CURVES.items():
        bone = pose_bone(armature, index)
        if bone is None:
            print(f"  warning: bone_{index} missing, skipping")
            continue
        base_rotation = base_pose[bone.name][1]
        for frame_index, frame in enumerate(FRAMES):
            scene.frame_set(frame)
            rotation = base_rotation.copy()
            for axis, angles in rotations:
                rotation = rotation @ Quaternion(axis, angles[frame_index])
            key_pose(bone, frame, rotation=rotation)
        print(f"  keyed bone_{index} ({bone.name})")

    scene.frame_set(FRAMES[0])
    bpy.ops.object.select_all(action="SELECT")

    os.makedirs(os.path.dirname(output_glb), exist_ok=True)
    export_kwargs = dict(
        filepath=output_glb,
        export_format="GLB",
        use_selection=True,
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_apply=False,
        export_force_sampling=True,
        export_frame_step=1,
    )
    try:
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError:
        # Older/newer exporters may not expose the sampling flags.
        export_kwargs.pop("export_force_sampling", None)
        export_kwargs.pop("export_frame_step", None)
        bpy.ops.export_scene.gltf(**export_kwargs)
    print(f"Exported attack clip to {output_glb}")


if __name__ == "__main__":
    main()
