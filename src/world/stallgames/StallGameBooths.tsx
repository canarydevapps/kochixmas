/**
 * The two game booths in the world: ring toss and balloon shoot, on the
 * festival ground's food frontage (see `config.ts` for where and why).
 *
 * Four draw calls for both booths (see `boothGeometry.ts`) plus one per vendor
 * figure in use, and only while the camera is near. Everything is built once;
 * the per-frame work is placing two vendors, with no allocation.
 *
 * The mini-games themselves are a DOM overlay
 * (`components/stallgames/StallGameOverlay`), not a camera move: the camera
 * controller has no exported way to be taken over, so the game is drawn in its
 * own small canvas over the world.
 */
import { useFrame } from '@react-three/fiber'
import { memo, useEffect, useMemo } from 'react'
import { Color, InstancedBufferAttribute, InstancedMesh, MeshBasicMaterial, MeshStandardMaterial, SphereGeometry } from 'three'
import { usePeople } from '../people/usePeople'
import { STAND_IN_RADIUS, StandIns, chooseAvatar, groundDistanceSq, type StandIn } from '../people/standIns'
import { BOOTHS } from './config'
import { VENDOR_SPOT, buildBoothMeshes, paintSigns } from './boothGeometry'

/**
 * The night fill: the booth bulbs are sprites-and-colour, not real lights (a
 * new light recompiles every lit shader in the scene), so the cloth glows a
 * little in its own colour instead, as if lit by them.
 */
const NIGHT_FILL = new Color('#ffcf99')
const NIGHT_FILL_LEVEL = 0.12

function patchEmissiveByVertexColour(material: MeshStandardMaterial, key: string): void {
  // The fill should glow in each piece's own colour, not one flat tint.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#if defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )\n  totalEmissiveRadiance *= vColor.rgb;\n#endif',
    )
  }
  material.customProgramCacheKey = () => key
}

type Vendor = { who: StandIn; x: number; z: number; yaw: number }

function StallGameBooths({ night }: { night: number }) {
  const meshes = useMemo(() => buildBoothMeshes(BOOTHS), [])
  const signTexture = useMemo(() => paintSigns(BOOTHS.map((b) => b.title)), [])

  const bodyMaterial = useMemo(() => {
    const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0 })
    patchEmissiveByVertexColour(m, 'stallgames-body')
    return m
  }, [])
  const bulbMaterial = useMemo(() => new MeshBasicMaterial({ vertexColors: true, toneMapped: false }), [])
  const signMaterial = useMemo(() => new MeshBasicMaterial({ map: signTexture, toneMapped: true }), [signTexture])

  const balloons = useMemo(() => {
    const geometry = new SphereGeometry(1, 12, 9)
    const material = new MeshStandardMaterial({ roughness: 0.35, metalness: 0 })
    patchEmissiveByVertexColour(material, 'stallgames-balloons')
    const mesh = new InstancedMesh(geometry, material, meshes.balloons.count)
    mesh.instanceMatrix.array.set(meshes.balloons.matrices)
    mesh.instanceMatrix.needsUpdate = true
    mesh.instanceColor = new InstancedBufferAttribute(meshes.balloons.colours, 3)
    mesh.castShadow = false
    mesh.computeBoundingSphere()
    return mesh
  }, [meshes])

  // Night: warm fill on the cloth, brighter bulbs, a lit sign.
  useEffect(() => {
    bodyMaterial.emissive.copy(NIGHT_FILL).multiplyScalar(night * NIGHT_FILL_LEVEL)
    bulbMaterial.color.setScalar(0.75 + 0.9 * night)
    signMaterial.color.setScalar(0.85 + 0.25 * night)
    const balloonMaterial = balloons.material as MeshStandardMaterial
    balloonMaterial.emissive.copy(NIGHT_FILL).multiplyScalar(night * NIGHT_FILL_LEVEL * 1.5)
  }, [night, bodyMaterial, bulbMaterial, signMaterial, balloons])

  useEffect(
    () => () => {
      meshes.body.dispose()
      meshes.bulbs.dispose()
      meshes.signs.dispose()
      bodyMaterial.dispose()
      bulbMaterial.dispose()
      signMaterial.dispose()
      signTexture?.dispose()
      balloons.geometry.dispose()
      ;(balloons.material as MeshStandardMaterial).dispose()
      balloons.dispose()
    },
    [meshes, bodyMaterial, bulbMaterial, signMaterial, signTexture, balloons],
  )

  return (
    <group name="stallgames">
      <mesh geometry={meshes.body} material={bodyMaterial} castShadow receiveShadow />
      <mesh geometry={meshes.bulbs} material={bulbMaterial} />
      <mesh geometry={meshes.signs} material={signMaterial} />
      <primitive object={balloons} />
      <BoothVendors night={night} />
    </group>
  )
}

/**
 * One real person beside each game, from the shared stand-in kit. Nothing is
 * drawn until the people have loaded, and nothing at all if they never do: the
 * booths then simply have nobody at them.
 */
function BoothVendors({ night }: { night: number }) {
  const people = usePeople()
  const set = useMemo(() => {
    if (people === null || people === 'failed') return null
    const taken = new Set<string>()
    const ids = [chooseAvatar(people, 'm', [], taken).id, chooseAvatar(people, 'f', [], taken).id]
    const stand = new StandIns(people, { pick: (a) => ids.includes(a.id), capacityPerAvatar: 1 })
    const vendors: Vendor[] = BOOTHS.map((site, i) => {
      const spot = VENDOR_SPOT[site.id]
      const c = Math.cos(site.yaw)
      const s = Math.sin(site.yaw)
      // Booth frame to world: +x local -> (cos yaw, -sin yaw), +z local -> (sin yaw, cos yaw).
      return {
        who: stand.cast(i, { id: ids[i] }),
        x: site.x + spot.x * c + spot.z * s,
        z: site.z - spot.x * s + spot.z * c,
        yaw: site.yaw,
      }
    })
    return { stand, vendors }
  }, [people])

  useEffect(() => {
    set?.stand.setFill(night, 1.2)
  }, [set, night])

  useEffect(() => () => set?.stand.dispose(), [set])

  useFrame((state) => {
    if (!set) return
    const cam = state.camera.position
    const r2 = STAND_IN_RADIUS * STAND_IN_RADIUS
    const now = state.clock.elapsedTime
    set.stand.begin()
    for (let i = 0; i < set.vendors.length; i++) {
      const v = set.vendors[i]
      if (groundDistanceSq(v.x, v.z, cam.x, cam.z) > r2) continue
      // Mostly idle; now and then calling out to the crowd.
      const clip = Math.sin(now * 0.21 + i * 2.1) > 0.75 ? 'talk' : i === 0 ? 'idle' : 'idle2'
      set.stand.place(v.who, v.x, 0, v.z, v.yaw, clip, now)
    }
    set.stand.end()
  })

  if (!set) return null
  return <primitive object={set.stand.group} />
}

export default memo(StallGameBooths)
