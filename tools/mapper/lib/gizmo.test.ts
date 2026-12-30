import { assert, assertEquals } from "@std/assert";
import { Object3D, PerspectiveCamera, Scene } from "three";
// The import map cannot express this addon path for deno test
// deno-lint-ignore no-import-prefix
import { TransformControls } from "npm:three@^0.188/examples/jsm/controls/TransformControls.js";
import { createTransformGizmos } from "./gizmo.ts";

function setup() {
  const overlay = new Scene();
  const proxy = new Object3D();
  const camera = new PerspectiveCamera(50, 1, 0.1, 1000);
  camera.position.set(0, -10, 6);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const gizmos = createTransformGizmos({
    Controls: TransformControls,
    camera,
    overlay,
    proxy,
  });
  return { overlay, proxy, camera, gizmos };
}

Deno.test("both gizmos are in the rendered scene and show once attached", () => {
  const { overlay, gizmos } = setup();
  assertEquals(overlay.children.length, 2);
  assert(overlay.children.every((c: Object3D) => !c.visible));
  gizmos.attach();
  assert(overlay.children.every((c: Object3D) => c.visible));
  gizmos.detach();
  assert(overlay.children.every((c: Object3D) => !c.visible));
});

Deno.test("move shows every arrow, rotate only the heading ring", () => {
  const { gizmos } = setup();
  assertEquals(gizmos.move.mode, "translate");
  assert(gizmos.move.showX && gizmos.move.showY && gizmos.move.showZ);
  assertEquals(gizmos.rotate.mode, "rotate");
  assert(!gizmos.rotate.showX && !gizmos.rotate.showY && gizmos.rotate.showZ);
});

Deno.test("only the gizmo whose handle is hit stays enabled", () => {
  const { overlay, gizmos } = setup();
  gizmos.attach();
  overlay.updateMatrixWorld(true);
  assert(!gizmos.claimHandle({ x: 0.95, y: 0.95 }));
  assert(gizmos.claimHandle({ x: 0, y: 0 })); // centre handle of the arrows
  assert(gizmos.move.enabled && !gizmos.rotate.enabled);
  gizmos.release();
  assert(gizmos.move.enabled && gizmos.rotate.enabled);
});
