"""Optional physical products for the viewer, read in spatial blocks."""

import numpy as np
import zarr

STORES = (
    "pavement_temperature",
    "temperature_l2",
    "temperature_l3",
    "temperature_l4",
    "water",
    "ice",
    "snow",
    "frost",
)
ANALYSIS = (*STORES, "q10", "q90", "subzero", "wet_subzero", "has_frost", "has_snow")
MAP = {
    "subzero",
    "wet_subzero",
    "has_frost",
    "has_snow",
    "refreezing",
    "deposition",
    "freezing_rain_contact",
    "snow_accumulation",
    "water",
    "snow",
    "q10",
    "q90",
}


def forecast_products(root, manifest, scenario):
    # Keep the core's joint event definitions and denominators. Never multiply
    # marginal fractions or infer a process from the modal road state.
    result = {}
    for path, variables in (
        (
            f"{scenario}/summaries",
            {
                **{
                    v: v + "_mean"
                    for v in (
                        *STORES,
                        "freezing_temperature",
                        "net_radiation",
                        "sensible_heat",
                        "latent_heat",
                        "net_flux",
                    )
                },
                **{
                    v: "probability_" + v
                    for v in (
                        "has_frost",
                        "has_snow",
                        "refreezing",
                        "deposition",
                        "freezing_rain_contact",
                        "snow_accumulation",
                    )
                },
                "q10": "surface_temperature_q0_1",
                "q90": "surface_temperature_q0_9",
            },
        ),
        (f"{scenario}/events", {"subzero": "subzero", "wet_subzero": "wet_subzero"}),
        (
            "weather/summaries",
            {v: v + "_mean" for v in ("air_temperature", "dew_point", "rain", "solid")},
        ),
    ):
        fields = manifest["groups"].get(path)
        if not fields:
            continue
        group = zarr.open_group(root / path, mode="r")
        for name, key in variables.items():
            if key in fields:
                field = group[key]
                if path.endswith("/events"):
                    expected = [("pavement_temperature", "lt", 0)]
                    if name == "wet_subzero":
                        expected.append(("water", "ge", 0.1))
                    actual = [
                        (v["variable"], v["operator"], v["threshold"])
                        for v in field.attrs.get("predicate", [])
                    ]
                    if sorted(expected) != sorted(actual):
                        continue
                result[name] = field
    return result


def history_products(road, conditions):
    values = {name: road[name].values.mean(axis=1) for name in STORES}
    values["q10"], values["q90"] = np.quantile(
        road.surface_temperature.values, [0.1, 0.9], axis=1
    )
    below = road.pavement_temperature.values < 0
    values["subzero"] = below.mean(axis=1)
    values["wet_subzero"] = (below & (road.water.values >= 0.1)).mean(axis=1)
    for name, bit in (("has_frost", 3), ("has_snow", 5)):
        values[name] = ((conditions & (1 << bit)) != 0).mean(axis=1)
    return values
