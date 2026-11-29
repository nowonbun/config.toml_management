"""로컬 주입 스키마의 제한된 편집 메타데이터와 Draft 7 검증."""

from __future__ import annotations

import copy
import datetime
import math
import re
from typing import Any
from urllib.parse import parse_qsl, urlsplit

import jsonschema


def is_sensitive(path: list[str]) -> bool:
    """이름 기반 비밀 경로를 보수적으로 분류한다."""
    return any(re.search(
        r'(?i)(secret|token|password|api.?key|authorization|credential|'
        r'headers?|env)', segment) for segment in path)


def descriptor_at(schema: dict[str, Any], path: list[str]
                  ) -> dict[str, Any] | None:
    """직접 속성 및 명시적 동적 맵 경로만 편집 가능하게 반환한다."""
    node = schema
    if not isinstance(node, dict):
        return None
    if '$ref' in node or any(
            key in node for key in ('allOf', 'anyOf', 'oneOf')):
        return None
    for segment in path:
        properties = node.get('properties', {})
        if segment in properties:
            node = properties[segment]
        elif isinstance(node.get('additionalProperties'), dict):
            node = node['additionalProperties']
        else:
            return None
        if not isinstance(node, dict):
            return None
        # 복합 스키마를 임의로 단순화하여 수정 권한을 넓히지 않는다.
        if '$ref' in node or any(
                key in node for key in ('allOf', 'anyOf', 'oneOf')):
            return None
    return node


def masked(value: Any, schema: dict[str, Any] | None,
           path: list[str] | None = None) -> Any:
    """비밀·미인식 자유문자열을 unchanged marker로 바꾼다."""
    path = path or []
    if is_sensitive(path):
        return {'redacted': True, 'unchanged': True}
    if isinstance(value, dict):
        return {key: masked(item, schema, path + [key])
                for key, item in value.items()}
    if isinstance(value, list):
        return [masked(item, schema, path) for item in value]
    if isinstance(value, str) and (_sensitive_string(value) or (
            schema is None or descriptor_at(schema, path) is None
            or re.search(r'(?i)(secret|bearer\s|sk-[a-z0-9]|gh[pousr]_|'
                         r'-----BEGIN .*PRIVATE KEY)', value))):
        return {'redacted': True, 'unchanged': True}
    if isinstance(value, int) and abs(value) > 2**53 - 1:
        return {'type': 'integer', 'value': str(value)}
    if isinstance(value, float) and not math.isfinite(value):
        return {'type': 'float', 'value': str(value)}
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return {'type': type(value).__name__, 'value': value.isoformat()}
    return value


def _sensitive_string(value: str) -> bool:
    try:
        parsed = urlsplit(value)
        if parsed.scheme and (parsed.username is not None or
                              parsed.password is not None):
            return True
        if any(re.search(r'(?i)(token|secret|password|api.?key|auth)', key)
               for key, _ in parse_qsl(parsed.query, keep_blank_values=True)):
            return True
    except ValueError:
        return False
    return False


def validate(schema: dict[str, Any], value: dict[str, Any]
             ) -> list[dict[str, Any]]:
    """에러 원문 값 대신 검증기 이름과 경로만 반환한다."""
    validator = jsonschema.Draft7Validator(schema)
    return [{'path': list(error.absolute_path),
             'message': f'스키마 제약 위반: {error.validator}'}
            for error in validator.iter_errors(value)]


def prepare_schema(schema: dict[str, Any] | None
                   ) -> dict[str, Any] | None:
    """원격 참조를 금지하고 외부 변경 없는 로컬 스키마를 복사한다."""
    if schema is None:
        return None
    result = copy.deepcopy(schema)
    jsonschema.Draft7Validator.check_schema(result)
    _check_refs(result)
    return result


def _check_refs(node: Any) -> None:
    if isinstance(node, dict):
        if '$id' in node and not node['$id'].startswith('#'):
            raise ValueError('외부 기준 URI는 허용되지 않습니다.')
        reference = node.get('$ref')
        if reference is not None and not reference.startswith('#'):
            raise ValueError('원격 스키마 참조는 허용되지 않습니다.')
        for child in node.values():
            _check_refs(child)
    elif isinstance(node, list):
        for child in node:
            _check_refs(child)


def descriptors(schema: dict[str, Any] | None) -> list[dict[str, Any]]:
    """정적 properties만 폼 기술자로 반환한다(전체 매핑 아님)."""
    result = []
    if schema is not None:
        _describe(schema, [], result)
    return result


def mcp_metadata(schema: dict[str, Any] | None,
                 server_names: list[str] | None = None) -> dict[str, Any]:
    """Return MCP field templates only when supplied by the local schema."""
    root = schema.get('properties', {}) if isinstance(schema, dict) else {}
    servers = root.get('mcp_servers') if isinstance(root, dict) else None
    template = (servers.get('additionalProperties')
                if isinstance(servers, dict) else None)
    if isinstance(template, dict) and descriptor_at(
            schema, ['mcp_servers', '__template__']) is not None:
        fields: list[dict[str, Any]] = []
        _describe(template, [], fields)
        return {'editable': any(field.get('editable') for field in fields),
                'fields': fields}
    static_properties = (servers.get('properties', {})
                         if isinstance(servers, dict) else {})
    server_fields = {}
    if isinstance(static_properties, dict):
        for name in server_names or []:
            item = static_properties.get(name)
            if isinstance(item, dict) and descriptor_at(
                    schema, ['mcp_servers', name]) is not None:
                fields = []
                _describe(item, [], fields)
                server_fields[name] = fields
    return {'editable': any(field.get('editable')
                            for fields in server_fields.values()
                            for field in fields),
            'fields': [], 'serverFields': server_fields}


def _describe(node: dict[str, Any], path: list[str], result: list) -> None:
    if not isinstance(node, dict):
        return
    for key, child in node.get('properties', {}).items():
        child_path = path + [key]
        if not isinstance(child, dict):
            result.append({'pathSegments': child_path, 'types': ['unknown'],
                           'description': '',
                           'renderer': 'unsupported', 'editable': False,
                           'sensitivity': is_sensitive(child_path)})
            continue
        field_type = child.get('type', 'unknown')
        descriptor = {
            'pathSegments': child_path,
            'types': field_type if isinstance(field_type, list)
            else [field_type],
            'description': child.get('description', ''),
            'renderer': field_type if isinstance(field_type, str)
            else 'unsupported',
            'sensitivity': is_sensitive(child_path),
            'editable': descriptor_at(node, [key]) is not None,
            'constraints': {key: value for key, value in child.items()
                            if key in ('minimum', 'maximum', 'minLength',
                                       'maxLength', 'minItems', 'maxItems',
                                       'pattern', 'uniqueItems')},
        }
        if 'enum' in child:
            descriptor['enumValues'] = child['enum']
        for source_name, target_name in (
                ('items', 'itemTypes'),
                ('additionalProperties', 'additionalPropertyTypes')):
            property_schema = child.get(source_name)
            if isinstance(property_schema, dict) and 'type' in property_schema:
                property_type = property_schema['type']
                descriptor[target_name] = (property_type
                                           if isinstance(property_type, list)
                                           else [property_type])
        result.append(descriptor)
        _describe(child, child_path, result)
