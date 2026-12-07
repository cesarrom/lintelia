'use client';

import { useCallback } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { PropertiesProps } from '../../schemas';
import { ImageConfig } from '@repo/lintelia/schemas';

export function ImageProperties({
  config,
  onChange,
}: PropertiesProps<ImageConfig>) {
  const handleChange = useCallback(
    (field: string) => (value: unknown) => {
      onChange({
        ...config,
        [field]: value,
      });
    },
    [config, onChange]
  );

  // Dimension limits live under `validation` in the image config schema.
  const handleValidationChange = useCallback(
    (field: 'maxWidth' | 'maxHeight') => (value: string) => {
      const parsed = parseInt(value, 10);
      onChange({
        ...config,
        validation: {
          ...config.validation,
          [field]: Number.isNaN(parsed) ? undefined : parsed,
        },
      });
    },
    [config, onChange]
  );

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Property Name</Label>
        <Input
          value={config.propertyName}
          onChange={(e) => handleChange('propertyName')(e.target.value)}
          placeholder="Enter property name"
        />
      </div>

      <div className="space-y-2">
        <Label>Label</Label>
        <Input
          value={config.label}
          onChange={(e) => handleChange('label')(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <Label>Description</Label>
        <Input
          value={config.description}
          onChange={(e) => handleChange('description')(e.target.value)}
        />
      </div>

      <div className="space-y-2">
        <Label>Max Size (bytes)</Label>
        <Input
          type="number"
          value={config.maxSize}
          onChange={(e) => handleChange('maxSize')(parseInt(e.target.value, 10))}
        />
      </div>

      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label>Max Width (px)</Label>
          <Input
            type="number"
            value={config.validation?.maxWidth ?? ''}
            onChange={(e) => handleValidationChange('maxWidth')(e.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label>Max Height (px)</Label>
          <Input
            type="number"
            value={config.validation?.maxHeight ?? ''}
            onChange={(e) => handleValidationChange('maxHeight')(e.target.value)}
          />
        </div>
      </div>

      <div className="flex items-center space-x-2">
        <Switch
          id="required"
          checked={config.required}
          onCheckedChange={handleChange('required')}
        />
        <Label htmlFor="required">Required</Label>
      </div>
    </div>
  );
} 