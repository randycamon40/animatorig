// placeholder.js — humanoid prosedural sederhana (Bone + mesh kapsul/kotak), T-pose, menghadap +Z.
import * as THREE from 'three';
const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function buildPlaceholder() {
  const root = new THREE.Group(); root.name = 'PlaceholderHumanoid';
  const mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.75 });
  const skin = mat(0xF2C14E), cloth = mat(0xA83232), pants = mat(0x6B3E1E), shoe = mat(0x2C3E50);
  const bone = (name, parent, x, y, z) => { const b = new THREE.Bone(); b.name = name; b.position.set(x, y, z); parent.add(b); return b; };
  const seg = (b, to, r, m) => {
    const len = to.length(), mesh = new THREE.Mesh(new THREE.CapsuleGeometry(r, Math.max(len - 2 * r, 0.001), 4, 10), m);
    mesh.position.copy(to).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(V(0, 1, 0), to.clone().normalize());
    b.add(mesh);
  };
  const P = 'mixamorig';
  const hips = bone(P + 'Hips', root, 0, 0.92, 0);
  const spine = bone(P + 'Spine', hips, 0, 0.08, 0);
  const spine1 = bone(P + 'Spine1', spine, 0, 0.12, 0);
  const spine2 = bone(P + 'Spine2', spine1, 0, 0.12, 0);
  const neck = bone(P + 'Neck', spine2, 0, 0.16, 0);
  const head = bone(P + 'Head', neck, 0, 0.07, 0);
  bone(P + 'HeadTop_End', head, 0, 0.2, 0);
  seg(hips, V(0, 0.08, 0), 0.14, pants); seg(spine, V(0, 0.12, 0), 0.13, cloth);
  seg(spine1, V(0, 0.12, 0), 0.14, cloth); seg(spine2, V(0, 0.16, 0), 0.12, cloth);
  seg(neck, V(0, 0.07, 0), 0.04, skin); seg(head, V(0, 0.2, 0), 0.1, skin);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.06), cloth); nose.position.set(0, 0.1, 0.1); head.add(nose); // penanda depan (+Z)
  for (const s of [1, -1]) {
    const n = P + (s > 0 ? 'Left' : 'Right');
    const sh = bone(n + 'Shoulder', spine2, s * 0.05, 0.1, 0), arm = bone(n + 'Arm', sh, s * 0.1, 0, 0);
    const fore = bone(n + 'ForeArm', arm, s * 0.28, 0, 0), hand = bone(n + 'Hand', fore, s * 0.26, 0, 0);
    bone(n + 'HandMiddle1', hand, s * 0.08, 0, 0);
    seg(sh, V(s * 0.1, 0, 0), 0.04, cloth); seg(arm, V(s * 0.28, 0, 0), 0.045, skin);
    seg(fore, V(s * 0.26, 0, 0), 0.04, skin); seg(hand, V(s * 0.08, 0, 0), 0.035, skin);
    const up = bone(n + 'UpLeg', hips, s * 0.09, -0.05, 0), leg = bone(n + 'Leg', up, 0, -0.42, 0), foot = bone(n + 'Foot', leg, 0, -0.4, 0);
    bone(n + 'ToeBase', foot, 0, -0.04, 0.1);
    seg(up, V(0, -0.42, 0), 0.07, pants); seg(leg, V(0, -0.4, 0), 0.06, pants);
    const sole = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.24), shoe); sole.position.set(0, -0.025, 0.05); foot.add(sole);
  }
  return root;
}
