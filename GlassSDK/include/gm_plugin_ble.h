#ifndef GM_PLUGIN_BLE_H
#define GM_PLUGIN_BLE_H

#include "gm_plugin_extensions.h"

/* Optional RESULT(CONNECT)/EBUSY/BOND_LIMIT payload, independent of ID 8.
 * Only aggregate counts are exposed. Managed is a subset of used, not the
 * number of records that are currently safe to remove. */
#define GM_BLE_LIMIT_SMP         1U
#define GM_BLE_LIMIT_ACCESSORIES 2U

typedef struct {
    uint8_t kind;
    uint8_t used;
    uint8_t limit;
    uint8_t managed;
} gm_ble_bond_limit_info_t;

/* Copy the v1 counters while event->data is valid. On false, keep the generic
 * pairing-full prompt for BOND_LIMIT; do not infer counts from the bond list. */
static inline bool gm_plugin_ble_bond_limit_info(
    const gm_ble_event_t *event, gm_ble_bond_limit_info_t *info)
{
    if (event == NULL || info == NULL || event->struct_size < sizeof(*event)
        || event->type != GM_BLE_EVENT_RESULT || event->operation != GM_BLE_OP_CONNECT
        || event->result != GM_PLUGIN_EBUSY || event->properties != GM_BLE_CONNECT_BOND_LIMIT
        || event->data_length != 5U || event->data == NULL) {
        return false;
    }
    const uint8_t *data = event->data;
    if (data[0] != 1U || (data[1] != GM_BLE_LIMIT_SMP && data[1] != GM_BLE_LIMIT_ACCESSORIES)
        || data[3] == 0 || data[2] < data[3] || data[4] > data[2]) {
        return false;
    }
    info->kind = data[1];
    info->used = data[2];
    info->limit = data[3];
    info->managed = data[4];
    return true;
}

/* Resolve the complete, optional native BLE GATT table. This does not open a
 * client or access the radio. The caller still validates the core Host used by
 * its plugin. Old firmware/Studio may return ENOTSUP; handle that explicitly.
 * ID 6 is an immutable full table, not a shorter prefix that can be probed by
 * reading tail pointers. Firmware must expose this complete contract or no ID 6.
 */
static inline gm_plugin_result_t gm_plugin_ble_get(
    const gm_plugin_host_api_t *host,
    const gm_plugin_ble_gatt_extension_api_t **ble)
{
    const void *found = NULL;
    gm_plugin_result_t result;
    const gm_plugin_ble_gatt_extension_api_t *table;

    if (ble == NULL) {
        return GM_PLUGIN_EINVAL;
    }
    *ble = NULL;
    if (host == NULL) {
        return GM_PLUGIN_EINVAL;
    }
    if (host->struct_size < GM_PLUGIN_HOST_API_MIN_SIZE || host->extension_get == NULL) {
        return GM_PLUGIN_ENOTSUP;
    }
    if (!GM_PLUGIN_VERSION_COMPATIBLE(host->abi_version, GM_PLUGIN_ABI_MIN_VERSION)) {
        return GM_PLUGIN_EVERSION;
    }
    result = host->extension_get(GM_PLUGIN_EXTENSION_BLE_GATT, &found);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    table = (const gm_plugin_ble_gatt_extension_api_t *)found;
    if (table == NULL || table->get_capabilities == NULL || table->open == NULL
        || table->close == NULL || table->get_connected_devices == NULL
        || table->scan_start == NULL || table->scan_stop == NULL || table->connect == NULL
        || table->disconnect == NULL || table->discover_service == NULL || table->read == NULL
        || table->write == NULL || table->subscribe == NULL || table->pair == NULL
        || table->discover_all == NULL || table->unbond == NULL
        || table->get_session_state == NULL || table->get_bonded_devices == NULL) {
        return GM_PLUGIN_ENOTSUP;
    }
    *ble = table;
    return GM_PLUGIN_OK;
}

/* Optional ID 7: do not read beyond the immutable ID 6 table to find refresh.
 * On older hosts, absence disables explicit refresh without blocking ID 6. */
static inline gm_plugin_result_t gm_plugin_ble_refresh_get(
    const gm_plugin_host_api_t *host,
    const gm_plugin_ble_gatt_refresh_extension_api_t **refresh)
{
    if (refresh == NULL) {
        return GM_PLUGIN_EINVAL;
    }
    *refresh = NULL;
    const gm_plugin_ble_gatt_extension_api_t *ble;
    gm_plugin_result_t result = gm_plugin_ble_get(host, &ble);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    const void *found = NULL;
    result = host->extension_get(GM_PLUGIN_EXTENSION_BLE_GATT_REFRESH, &found);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    const gm_plugin_ble_gatt_refresh_extension_api_t *table =
        (const gm_plugin_ble_gatt_refresh_extension_api_t *)found;
    if (table == NULL || table->refresh_all == NULL) {
        return GM_PLUGIN_ENOTSUP;
    }
    *refresh = table;
    return GM_PLUGIN_OK;
}

/* Optional ID 8. Fall back to ID 6's plugin-owned list when unavailable. */
static inline gm_plugin_result_t gm_plugin_ble_bond_list_get(
    const gm_plugin_host_api_t *host,
    const gm_plugin_ble_gatt_bond_list_extension_api_t **bond_list)
{
    if (bond_list == NULL) {
        return GM_PLUGIN_EINVAL;
    }
    *bond_list = NULL;
    const gm_plugin_ble_gatt_extension_api_t *ble;
    gm_plugin_result_t result = gm_plugin_ble_get(host, &ble);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    const void *found = NULL;
    result = host->extension_get(GM_PLUGIN_EXTENSION_BLE_GATT_BOND_LIST, &found);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    const gm_plugin_ble_gatt_bond_list_extension_api_t *table =
        (const gm_plugin_ble_gatt_bond_list_extension_api_t *)found;
    if (table == NULL || table->get_bonded_accessories == NULL) {
        return GM_PLUGIN_ENOTSUP;
    }
    *bond_list = table;
    return GM_PLUGIN_OK;
}

/* ID 8 v1 is only one slot. Query that slot synchronously before converting
 * its pointer; OK, old-host errors and any other layout are not v2 proof. */
static inline gm_plugin_result_t gm_plugin_ble_bond_list_v2_get(
    const gm_plugin_host_api_t *host,
    const gm_plugin_ble_gatt_bond_list_v2_extension_api_t **bond_list)
{
    if (bond_list == NULL) {
        return GM_PLUGIN_EINVAL;
    }
    *bond_list = NULL;
    const gm_plugin_ble_gatt_bond_list_extension_api_t *v1;
    gm_plugin_result_t result = gm_plugin_ble_bond_list_get(host, &v1);
    if (result != GM_PLUGIN_OK) {
        return result;
    }
    if (v1->get_bonded_accessories(GM_BLE_BOND_LIST_V2_QUERY, 0) != GM_BLE_BOND_LIST_V2_INFO) {
        return GM_PLUGIN_ENOTSUP;
    }
    const gm_plugin_ble_gatt_bond_list_v2_extension_api_t *table =
        (const gm_plugin_ble_gatt_bond_list_v2_extension_api_t *)v1;
    if (table->get_bond_records == NULL || table->unbond_recovered == NULL) {
        return GM_PLUGIN_ENOTSUP;
    }
    *bond_list = table;
    return GM_PLUGIN_OK;
}

#endif
