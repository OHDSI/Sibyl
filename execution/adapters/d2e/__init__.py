"""Compatibility bindings. Only activated by the D2E entry points."""

from importlib import import_module

_SERVICES = {
    "DBDao": "dao.DBDao",
    "WebAPI": "api.WebAPI",
    "AnalyticsSvcAPI": "api.AnalyticsSvcAPI",
    "StrategusAnalysisAPI": "api.StrategusAnalysisAPI",
    "StrategusResultsStorageAPI": "api.StrategusResultsStorageAPI",
    "StrategusResultsAPI": "api.StrategusResultsAPI",
    "PortalServerAPI": "api.PortalServerAPI",
    "preload_auth_tokens": "api.PrefectAPI",
}


def __getattr__(name):
    if name not in _SERVICES:
        raise AttributeError(name)
    return getattr(import_module("_shared_flow_utils." + _SERVICES[name]), name)
