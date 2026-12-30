import type { Camera, Object3D, Scene } from "three";

/**
 * @remarks TransformControls is not an Object3D: only getHelper() can be added
 * to a scene. Each instance has one mode, so arrows and ring are two instances,
 * and claimHandle keeps a single one active per drag.
 */

// The part of three's TransformControls used here
interface Gizmo {
  enabled: boolean;
  axis: string | null;
  object?: unknown;
  showX: boolean;
  showY: boolean;
  showZ: boolean;
  mode: string;
  addEventListener(type: string, fn: (event: { value: unknown }) => void): void;
  removeEventListener(
    type: string,
    fn: (event: { value: unknown }) => void,
  ): void;
  setMode(mode: "translate" | "rotate"): void;
  setSpace(space: "world"): void;
  setSize(size: number): void;
  attach(object: Object3D): unknown;
  detach(): unknown;
  getHelper(): Object3D;
  pointerHover(pointer: PointerEvent): void;
  dispose(): void;
}

// Move arrows and a heading ring shown together on one proxy. A
// TransformControls instance has a single mode, so this needs two. Controls is
// injected so the caller's copy of three is the one used.
export function createTransformGizmos<T extends Gizmo>(o: {
  Controls: new (camera: Camera, domElement?: HTMLElement) => T;
  camera: Camera;
  domElement?: HTMLElement;
  overlay: Scene; // drawn over the world
  proxy: Object3D;
}) {
  const move = new o.Controls(o.camera, o.domElement);
  move.setMode("translate");
  move.setSpace("world");
  const rotate = new o.Controls(o.camera, o.domElement);
  rotate.setMode("rotate");
  rotate.setSpace("world");
  rotate.showX = false;
  rotate.showY = false;
  rotate.setSize(1.7); // the ring sits outside the arrow tips
  const both = [move, rotate];
  // The controls are not Object3Ds; their helpers are what gets drawn
  for (const c of both) o.overlay.add(c.getHelper());

  const release = () => {
    for (const c of both) c.enabled = true;
  };

  return {
    move,
    rotate,
    release,
    attach() {
      for (const c of both) c.attach(o.proxy);
    },
    detach() {
      for (const c of both) c.detach();
    },
    // True when the pointer (NDC) is on a handle. The other gizmo is disabled
    // until release() so that only one of them starts dragging.
    claimHandle(pointer: { x: number; y: number }): boolean {
      release();
      if (!move.object) return false;
      for (const [hit, other] of [[move, rotate], [rotate, move]]) {
        hit.pointerHover({ ...pointer, button: 0 } as unknown as PointerEvent);
        if (hit.axis !== null) {
          other.enabled = false;
          other.axis = null;
          return true;
        }
      }
      return false;
    },
    dispose() {
      for (const c of both) {
        c.detach();
        o.overlay.remove(c.getHelper());
        c.dispose();
      }
    },
  };
}
