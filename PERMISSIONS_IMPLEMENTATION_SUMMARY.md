# Permissions Implementation - Summary

## Quick Overview
Adds permission-based filtering for endpoints/models. Blocks chat input when user lacks permission.

## Files Changed: 6 Total

### New Files (3)
1. `client/src/components/Chat/Menus/Endpoints/components/FilteredEndpoints.tsx`
2. `client/src/hooks/Input/useRequiresPermission.ts`
3. `client/src/hooks/Endpoint/mockApi.ts`

### Modified Files (4)
4. `client/src/components/Chat/Menus/Endpoints/components/EndpointItem.tsx`
5. `client/src/components/Chat/Menus/Endpoints/ModelSelectorContext.tsx`
6. `client/src/components/Chat/Input/ChatForm.tsx`
7. `client/src/hooks/Input/index.ts`

---

## Changes Summary

### 1. EndpointItem.tsx
**Change:** 2 lines changed

**Line 15 (NEW):** Added import
```typescript
// BEFORE: (no import)
// ... existing imports ...

// AFTER:
import { FilteredEndpoints } from './FilteredEndpoints';
```

**Lines 247-250:** Changed `renderEndpoints` function
```typescript
// BEFORE (lines 247-253):
export function renderEndpoints(mappedEndpoints: Endpoint[]) {
  return mappedEndpoints.map((endpoint, index) => (
    <EndpointItem
      endpoint={endpoint}
      endpointIndex={index}
      key={`endpoint-${endpoint.value}-${index}`}
    />
  ));
}

// AFTER (lines 247-250):
export function renderEndpoints(mappedEndpoints: Endpoint[]) {
  // CUSTOM - Use FilteredEndpoints for permission-based filtering
  return <FilteredEndpoints endpoints={mappedEndpoints} />;
}
```

### 2. FilteredEndpoints.tsx (NEW)
**Purpose:** Filters endpoints/models visually based on permissions
- Returns empty array while loading (prevents flash)
- Filters endpoints by `apiProviders`
- Filters models by `modelsByProvider`
- Hides endpoints not in `modelsByProvider` (doesn't show all models as fallback)
- Removed logic that always shows selected endpoint (now strictly filters by permissions)

### 3. ModelSelectorContext.tsx
**Change:** Set `mappedEndpoints = []` when API fails + Validate/reset model when permissions load

**Line 2 (MODIFIED):** Added `useEffect` import
```typescript
// BEFORE:
import React, { createContext, useContext, useState, useMemo } from 'react';

// AFTER:
import React, { createContext, useContext, useState, useMemo, useEffect } from 'react';
```

**Line 11 (NEW):** Added `useSetIndexOptions` import
```typescript
// BEFORE:
import {
  useAgentDefaultPermissionLevel,
  useSelectorEffects,
  useKeyDialog,
  useEndpoints,
} from '~/hooks';

// AFTER:
import {
  useAgentDefaultPermissionLevel,
  useSelectorEffects,
  useKeyDialog,
  useEndpoints,
  useSetIndexOptions,
} from '~/hooks';
```

**Line 19 (NEW):** Added imports
```typescript
// BEFORE: (no import)
import { filterItems } from './utils';

// AFTER:
import { filterItems } from './utils';
// CUSTOM - Added permissions check
import { useMockPermissions } from '~/hooks/Endpoint/mockApi';
import { updateLastSelectedModel } from '~/utils';
```

**Lines 99-105:** Renamed `mappedEndpoints` to `originalMappedEndpoints`
```typescript
// BEFORE (line 99):
const { mappedEndpoints, endpointRequiresUserKey } = useEndpoints({
  agents,
  assistantsMap,
  startupConfig,
  endpointsConfig,
});

// AFTER (lines 99-105):
const { mappedEndpoints: originalMappedEndpoints, endpointRequiresUserKey } = useEndpoints({
  agents,
  assistantsMap,
  startupConfig,
  endpointsConfig,
});
```

**Lines 107-125 (NEW):** Added permission check and mappedEndpoints logic
```typescript
// BEFORE: (no code - mappedEndpoints was used directly)

// AFTER (lines 107-125):
// ===================================================
// CUSTOM - Check permissions API status
// If API returns error or null, set mappedEndpoints to empty array
// ===================================================
const {
  error: permissionsError,
  data: permissionsData,
  providers,
  modelsByProvider,
  isLoading: permissionsLoading,
} = useMockPermissions();
const mappedEndpoints = useMemo(() => {
  // If API returned error or null data, return empty array
  if (permissionsError || !permissionsData) {
    return [];
  }
  // Otherwise return original mappedEndpoints
  return originalMappedEndpoints;
}, [originalMappedEndpoints, permissionsError, permissionsData]);
// ===================================================
```

**Lines 166-241 (NEW):** Added model validation and reset logic
```typescript
// BEFORE: (no code - no model validation)

// AFTER (lines 166-241):
// ===================================================
// CUSTOM - Validate and reset model when permissions load
// If the selected model from localStorage is not in allowed models,
// reset it to the first allowed model that exists in both API permissions
// and LibreChat's available models
// ===================================================
const { setOption } = useSetIndexOptions();
useEffect(() => {
  // Don't validate while permissions are still loading
  if (permissionsLoading) {
    return;
  }

  // Don't validate if API failed or no permissions data
  if (permissionsError || !permissionsData || !providers || !modelsByProvider) {
    return;
  }

  // Skip validation for agents/assistants endpoints
  if (
    !endpoint ||
    isAgentsEndpoint(endpoint) ||
    isAssistantsEndpoint(endpoint) ||
    endpoint === EModelEndpoint.azureAssistants
  ) {
    return;
  }

  // Skip if no model is selected
  if (!model) {
    return;
  }

  // Check if endpoint is in allowed providers
  const providersSet = new Set(providers);
  if (!providersSet.has(endpoint as EModelEndpoint)) {
    // Endpoint not allowed - switch to first allowed endpoint
    if (providers.length > 0 && onSelectEndpoint) {
      const firstAllowedEndpoint = providers[0] as EModelEndpoint;
      const endpointData = mappedEndpoints.find((ep) => ep.value === firstAllowedEndpoint);
      const availableModels = endpointData?.models?.map((m) => m.name) ?? [];
      const allowedModelsForEndpoint = modelsByProvider[firstAllowedEndpoint] ?? [];

      // Find intersection of allowed and available models
      const allowedModelsSet = new Set(allowedModelsForEndpoint);
      const validModels = availableModels.filter(
        (m) => allowedModelsForEndpoint.length === 0 || allowedModelsSet.has(m),
      );

      if (validModels.length > 0 || allowedModelsForEndpoint.length === 0) {
        const firstValidModel = validModels[0] ?? availableModels[0] ?? '';
        if (firstValidModel) {
          // Use onSelectEndpoint to properly switch endpoints
          onSelectEndpoint(firstAllowedEndpoint, { model: firstValidModel });
          // Update localStorage
          updateLastSelectedModel({
            endpoint: firstAllowedEndpoint,
            model: firstValidModel,
          });
          // Update selectedValues to keep UI in sync
          setSelectedValues((prev) => ({
            ...prev,
            endpoint: firstAllowedEndpoint,
            model: firstValidModel,
          }));
        }
      }
    }
    return;
  }

  // Check if current model is in allowed models for this endpoint
  const allowedModels = modelsByProvider[endpoint];
  if (allowedModels && allowedModels.length > 0) {
    if (!allowedModels.includes(model)) {
      // Current model is not allowed - find intersection between:
      // 1. Allowed models from API permissions
      // 2. Available models from LibreChat
      const endpointData = mappedEndpoints.find((ep) => ep.value === endpoint);
      const availableModels = endpointData?.models?.map((m) => m.name) ?? [];
      // Find models that exist in BOTH allowed and available lists
      const allowedModelsSet = new Set(allowedModels);
      const validModels = availableModels.filter((m) => allowedModelsSet.has(m));
      // Reset to first valid model that exists in both lists
      if (validModels.length > 0) {
        const firstValidModel = validModels[0];
        setOption('model')(firstValidModel);
        // Update localStorage
        updateLastSelectedModel({
          endpoint,
          model: firstValidModel,
        });
        // Also update selectedValues to keep UI in sync
        setSelectedValues((prev) => ({
          ...prev,
          model: firstValidModel,
        }));
      }
      // If no intersection found, don't reset (let useRequiresPermission handle blocking)
    }
  }
}, [
  permissionsLoading,
  permissionsError,
  permissionsData,
  providers,
  modelsByProvider,
  endpoint,
  model,
  mappedEndpoints,
  setOption,
  setSelectedValues,
  onSelectEndpoint,
]);
// ===================================================
```

### 4. ChatForm.tsx
**Change:** Block input when no permission

**Line 17 (NEW):** Added import
```typescript
// BEFORE (line 16):
  useRequiresKey,

// AFTER (lines 16-17):
  useRequiresKey,
  useRequiresPermission,
```

**Line 68 (NEW):** Added permission check hook
```typescript
// BEFORE (line 67):
  const { requiresKey } = useRequiresKey();
  const methods = useChatFormContext();

// AFTER (lines 67-69):
  const { requiresKey } = useRequiresKey();
  const { requiresPermission } = useRequiresPermission();
  const methods = useChatFormContext();
```

**Lines 106-109:** Updated `disableInputs` logic
```typescript
// BEFORE (lines 104-107):
  const disableInputs = useMemo(
    () => requiresKey || invalidAssistant,
    [requiresKey, invalidAssistant],
  );

// AFTER (lines 106-109):
  const disableInputs = useMemo(
    () => requiresKey || invalidAssistant || requiresPermission,
    [requiresKey, invalidAssistant, requiresPermission],
  );
```

### 5. useRequiresPermission.ts (NEW)
**Purpose:** Hook to check if endpoint/model has permission
- Returns `true` if: API fails, endpoint not allowed, model not allowed
- Returns `false` if: Has permission or still loading

### 6. hooks/Input/index.ts
**Change:** Export new hook
```typescript
export { default as useRequiresPermission } from './useRequiresPermission';
```

### 7. mockApi.ts (NEW)
**Purpose:** Fetches user permissions from external API
- `getMockPermissions()` - API function to fetch permissions
- `useMockPermissions()` - React hook that uses user email and token
- Returns: `providers`, `modelsByProvider`, `isLoading`, `error`, `data`
- Handles API errors and loading states
- **Provider Name Normalization:** Normalizes provider names from API to match `EModelEndpoint` values (handles case variations like "anthropic", "Anthropic", "ANTHROPIC")

---

## API Integration

**Endpoint:** `/external-permissions-api/permissions/{email}`  
**Proxy:** `vite.config.ts` → `https://dev.areebgpt.arm.areeb.me/api/v1/user/permissions/{email}`

**Response Format:**
```json
{
  "email": "user@example.com",
  "permissions": [
    { "provider": "openAI", "models": ["gpt-4o", "gpt-3.5-turbo"] },
    { "provider": "google", "models": ["gemini-2.0-flash-001"] }
  ]
}
```

---

## How It Works

1. **Visual Filtering** (`FilteredEndpoints.tsx`)
   - Shows only allowed endpoints/models in dropdown
   - Hides endpoints not in `modelsByProvider` (strict filtering)
   - Returns empty array while loading (prevents flash)

2. **Functional Blocking** (`useRequiresPermission.ts` + `ChatForm.tsx`)
   - Blocks chat input when no permission
   - Blocks when API fails

3. **Error Handling** (`ModelSelectorContext.tsx`)
   - Returns empty array when API fails
   - Prevents showing incorrect data

4. **Model Validation & Endpoint Switching** (`ModelSelectorContext.tsx`)
   - Validates selected endpoint/model when permissions load
   - **Endpoint Switching:** If current endpoint is not allowed, automatically switches to first allowed endpoint with valid model
   - **Model Validation:** If current model is not allowed, switches to first valid model for that endpoint
   - Finds intersection between API permissions and LibreChat's available models
   - Updates `lastSelectedModel` in localStorage when switching endpoints/models
   - Prevents invalid models from localStorage (e.g., `{"openAI": "gpt-5.1"}` when OpenAI is filtered out)
   - Ensures default displayed model is always a valid, allowed model

5. **Provider Name Normalization** (`mockApi.ts`)
   - Normalizes provider names from API response to match `EModelEndpoint` values
   - Handles case variations (e.g., "anthropic", "Anthropic", "ANTHROPIC" → `EModelEndpoint.anthropic`)
   - Ensures correct matching between API provider names and LibreChat endpoint values
