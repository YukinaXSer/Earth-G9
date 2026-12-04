"""Restore the passage scan's own ceiling over the mountain mouth's recess, under the scanned cliff."""
import importlib.util
import json
from pathlib import Path
import struct
import sys

import numpy as np
import trimesh
from scipy.spatial import cKDTree

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / 'public/cave'
TYPES = {5120: 'i1', 5121: 'u1', 5122: '<i2', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
SIZES = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
SCALE = {'i1': 127, 'u1': 255, '<i2': 32767, '<u2': 65535}


def read(path):
    raw = path.read_bytes()
    length = struct.unpack_from('<I', raw, 12)[0]
    document = json.loads(raw[20:20 + length])
    base = 28 + length

    def accessor(index):
        a = document['accessors'][index]
        view = document['bufferViews'][a['bufferView']]
        dtype, size = TYPES[a['componentType']], SIZES[a['type']]
        item = np.dtype(dtype).itemsize
        return np.ndarray((a['count'], size), dtype=dtype, buffer=raw,
                          offset=base + view.get('byteOffset', 0) + a.get('byteOffset', 0),
                          strides=(view.get('byteStride', size * item), item)).copy()
    return document, accessor


def decoded(document, accessor, index):
    a = document['accessors'][index]
    values = accessor(index).astype(float)
    return values / SCALE[TYPES[a['componentType']]] if a.get('normalized') else values


def mesh_of(document, accessor):
    primitive = document['meshes'][0]['primitives'][0]
    node = document['nodes'][0]
    positions = decoded(document, accessor, primitive['attributes']['POSITION']) * node.get('scale', [1, 1, 1]) + node.get('translation', [0, 0, 0])
    faces = accessor(primitive['indices']).astype(int).reshape(-1, 3)
    return trimesh.Trimesh(positions, faces, process=False), primitive, node


def ceiling_faces(source, fitted, cliff, mouth, depth_range=(-4.5, -.05), min_height=4.5):
    centers = source.triangles_center
    depth = (source.triangles - np.array(mouth['floorCenter'])) @ np.array(mouth['outward'])
    zone = np.where((depth.max(axis=1) <= depth_range[1]) & (depth.min(axis=1) > depth_range[0]) &
                    (centers[:, 1] > mouth['floorCenter'][1] + min_height))[0]
    _, rays, _ = cliff.ray.intersects_location(centers[zone], np.tile([0, 1, 0], (len(zone), 1)))
    covered = np.zeros(len(zone), bool)
    covered[np.unique(rays)] = True
    missing = cKDTree(fitted.triangles_center).query(centers[zone])[0] > .02
    return zone[covered & missing]


def main():
    data = json.loads((ROOT / 'src/cave/cave-data.json').read_text())
    source_doc, source_read = read(PUBLIC / 'cave.glb')
    source, source_primitive, source_node = mesh_of(source_doc, source_read)
    cliff = mesh_of(*read(PUBLIC / 'mouth-mountain.glb'))[0]
    path = PUBLIC / 'cave-fitted.glb'
    document, accessor = read(path)
    fitted, primitive, node = mesh_of(document, accessor)
    lo, extent = np.array(node['translation']), np.array(node['scale'])
    faces = source.faces[ceiling_faces(source, fitted, cliff, data['mouths'][1])]
    # The quantized fitted box ends at the lip; faces reaching past it belong to the cliff's side, not the roof.
    faces = faces[((source.vertices[faces] >= lo - 1e-6) & (source.vertices[faces] <= lo + extent + 1e-6)).all(axis=(1, 2))]
    if not len(faces):
        print('Mountain mouth ceiling already restored')
        return
    used, inverse = np.unique(faces, return_inverse=True)
    positions = source.vertices[used]
    attributes = source_primitive['attributes']
    source_scale = np.array(source_node.get('scale', [1, 1, 1]))
    normals = decoded(source_doc, source_read, attributes['NORMAL'])[used] / source_scale
    normals /= np.maximum(np.linalg.norm(normals, axis=1)[:, None], 1e-12)
    colors = decoded(source_doc, source_read, attributes['COLOR_0'])[used, :3]
    spec = importlib.util.spec_from_file_location('pipeline', ROOT / 'scripts/prepare-cave.py')
    pipeline = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(pipeline)
    route = pipeline.route_parameters(positions, np.array(data['route']))
    encoded_normals = normals * extent
    encoded_normals /= np.maximum(np.linalg.norm(encoded_normals, axis=1)[:, None], 1e-12)
    added = {'POSITION': (positions - lo) / extent, 'NORMAL': encoded_normals, 'COLOR_0': colors, '_CAVE_ROUTE': route[:, None]}
    count = len(fitted.vertices)
    arrays = {}
    for name, index in primitive['attributes'].items():
        a = document['accessors'][index]
        dtype = TYPES[a['componentType']]
        old = accessor(index)
        new = np.zeros((len(used), old.shape[1]), dtype=dtype)
        if name in added:
            values = added[name]
            width = values.shape[1]
            new[:, :width] = np.round(values * SCALE[dtype]).astype(dtype) if a.get('normalized') else values.astype(dtype)
            if name == 'POSITION':
                new[:, :width] = np.clip(np.round(values * SCALE[dtype]), 0, SCALE[dtype]).astype(dtype)
        arrays[index] = np.concatenate([old, new])
    indices = np.concatenate([accessor(primitive['indices']).reshape(-1), (inverse.reshape(-1) + count).astype('<u4')])
    arrays[primitive['indices']] = indices.astype('<u4')[:, None]
    blob, views = bytearray(), []
    for index in sorted(arrays):
        array = np.ascontiguousarray(arrays[index])
        blob.extend(b'\0' * (-len(blob) % 4))
        view = {'buffer': 0, 'byteOffset': len(blob), 'byteLength': array.nbytes,
                'target': 34963 if index == primitive['indices'] else 34962}
        a = document['accessors'][index]
        a.update(bufferView=len(views), count=len(array))
        a.pop('byteOffset', None)
        if index != primitive['indices']:
            row = array.shape[1] * array.itemsize
            if row % 4:
                pad = (4 - row % 4) // array.itemsize
                array = np.ascontiguousarray(np.pad(array, ((0, 0), (0, pad))))
            view['byteStride'] = array.strides[0]
            view['byteLength'] = array.nbytes
        views.append(view)
        blob.extend(array.tobytes())
    document['bufferViews'] = views
    document['buffers'] = [{'byteLength': len(blob)}]
    header = json.dumps(document, separators=(',', ':')).encode()
    header += b' ' * (-len(header) % 4)
    blob.extend(b'\0' * (-len(blob) % 4))
    path.write_bytes(struct.pack('<III', 0x46546c67, 2, 28 + len(header) + len(blob)) +
                     struct.pack('<II', len(header), 0x4e4f534a) + header +
                     struct.pack('<II', len(blob), 0x004e4942) + bytes(blob))
    print(f'Restored {len(faces)} scanned ceiling triangles over the mountain mouth')


if __name__ == '__main__':
    main()
