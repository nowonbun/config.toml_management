import pathlib
import os
import stat
import tempfile
from unittest import mock

import pytest

from control_center import skills


def test_catalog_parses_metadata_and_only_local_existing_references():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        _catalog_test(pathlib.Path(temp))


def _catalog_test(tmp_path):
    root = tmp_path / '.agents'
    folder = root / 'skills' / 'demo'
    folder.mkdir(parents=True)
    (folder / 'SKILL.md').write_text(
        '---\nname: demo\ndescription: sample\n---\n[guide](guide.md) [missing](nope.md)\n',
        encoding='utf-8')
    (folder / 'guide.md').write_text('# Guide\n', encoding='utf-8')
    nested = folder / 'scripts'
    nested.mkdir()
    (nested / 'setup.py').write_text('print("not run")\n', encoding='utf-8')
    service = skills.SkillsService()
    catalog = service.open_root(root, 'session')
    assert catalog['skills'][0]['name'] == 'demo'
    assert any(f['path'].endswith('scripts/setup.py')
               for f in catalog['skills'][0]['files'])
    entry = catalog['skills'][0]['entryFileId']
    body = service.get_file(catalog['rootId'], entry, 'session')
    assert {r['status'] for r in body['references']} == {'resolved', 'unresolved'}
    refreshed = service.catalog(catalog['rootId'], 'session')
    assert refreshed['skills'][0]['skillId'] == catalog['skills'][0]['skillId']
    assert refreshed['skills'][0]['entryFileId'] == entry
    assert all('path' not in ref or not pathlib.Path(ref['path']).is_absolute()
               for ref in body['references'])


def test_rejects_foreign_session_and_file_id():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        _foreign_test(pathlib.Path(temp))


def _foreign_test(tmp_path):
    folder = tmp_path / 'skills' / 'demo'
    folder.mkdir(parents=True)
    (folder / 'SKILL.md').write_text('---\nname: demo\n---\n', encoding='utf-8')
    service = skills.SkillsService()
    catalog = service.open_root(tmp_path, 'one')
    with pytest.raises(skills.SkillsError):
        service.get_file(catalog['rootId'], catalog['skills'][0]['entryFileId'], 'two')
    other = tmp_path / 'other' / 'skills' / 'demo'
    other.mkdir(parents=True)
    (other / 'SKILL.md').write_text('---\nname: other\ndescription: test\n---\n', encoding='utf-8')
    second = service.open_root(other.parents[1], 'one')
    with pytest.raises(skills.SkillsError):
        service.get_file(second['rootId'], catalog['skills'][0]['entryFileId'], 'one')


def test_non_text_file_not_returned_as_content():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        _binary_test(pathlib.Path(temp))


def _binary_test(tmp_path):
    folder = tmp_path / 'skills' / 'demo'
    folder.mkdir(parents=True)
    (folder / 'SKILL.md').write_text('---\nname: demo\n---\n', encoding='utf-8')
    (folder / 'payload.bin').write_bytes(b'\x00\xff')
    service = skills.SkillsService()
    catalog = service.open_root(tmp_path, 'one')
    item = next(f for f in catalog['skills'][0]['files'] if f['path'].endswith('/payload.bin'))
    assert item['kind'] == 'binary'
    with pytest.raises(skills.SkillsError):
        service.get_file(catalog['rootId'], item['fileId'], 'one')


def test_forbidden_path_is_denied_before_any_filesystem_probe(monkeypatch):
    with mock.patch.object(pathlib.Path, 'lstat', side_effect=AssertionError('filesystem probe')) as probe:
        with pytest.raises(skills.SkillsDenied):
            skills.SkillsService().open_root(pathlib.Path('D:/work/security'), 'session')
    probe.assert_not_called()


def test_replaced_symlink_file_is_rejected_before_content_open():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        root = pathlib.Path(temp) / '.agents'
        skill = root / 'skills' / 'demo'
        skill.mkdir(parents=True)
        source = skill / 'SKILL.md'
        source.write_text('---\nname: demo\ndescription: safe\n---\n', encoding='utf-8')
        service = skills.SkillsService()
        catalog = service.open_root(root, 'session')
        file_id = catalog['skills'][0]['entryFileId']
        original_lstat = pathlib.Path.lstat

        def replaced(path):
            if path == source:
                return os.stat_result((stat.S_IFLNK | 0o777, 0, 0, 0, 0, 0, 0, 0, 0, 0))
            return original_lstat(path)

        with (mock.patch.object(pathlib.Path, 'lstat', autospec=True, side_effect=replaced),
              mock.patch.object(pathlib.Path, 'open', autospec=True) as opened):
            with pytest.raises(skills.SkillsError):
                service.get_file(catalog['rootId'], file_id, 'session')
        opened.assert_not_called()


def test_deep_front_matter_warns_without_aborting_other_skills():
    with tempfile.TemporaryDirectory(dir=pathlib.Path(__file__).parent) as temp:
        root = pathlib.Path(temp) / '.agents'
        bad = root / 'skills' / 'deep'
        good = root / 'skills' / 'valid'
        bad.mkdir(parents=True)
        good.mkdir(parents=True)
        nested = '[' * 1500 + '"value"' + ']' * 1500
        (bad / 'SKILL.md').write_text(f'---\nname: {nested}\n---\n', encoding='utf-8')
        (good / 'SKILL.md').write_text(
            '---\nname: valid\ndescription: ordinary\n---\n', encoding='utf-8')
        catalog = skills.SkillsService().open_root(root, 'session')
        assert {item['name'] for item in catalog['skills']} >= {'deep', 'valid'}
        assert any(item['warnings'] for item in catalog['skills'] if item['name'] == 'deep')
