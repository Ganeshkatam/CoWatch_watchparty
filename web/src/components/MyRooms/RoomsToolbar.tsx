import React, { useState } from "react";
import {
  TextInput,
  Menu,
  SegmentedControl,
  Center,
  Button,
  Popover,
  Group,
  ActionIcon,
  Tooltip,
} from "@mantine/core";
import {
  IconSearch,
  IconLayoutGrid,
  IconList,
  IconAdjustmentsHorizontal,
  IconCheck,
  IconX,
  IconLock,
  IconArrowsSort,
  IconChevronDown,
  IconRefresh,
} from "@tabler/icons-react";
import styles from "./MyRooms.module.css";

const filterLabelMap: Record<string, string> = {
  all: "All",
  active: "Active",
  inactive: "Inactive",
  expiring: "Expiring",
  permanent: "Permanent",
  finished: "Finished",
  protected: "Protected",
};

const statusOptions = [
  { id: "all", label: "All Rooms" },
  { id: "active", label: "Active", color: "var(--mantine-color-green-5)" },
  { id: "inactive", label: "Inactive", color: "var(--mantine-color-yellow-5)" },
  { id: "expiring", label: "Expiring", color: "var(--mantine-color-orange-5)" },
  { id: "permanent", label: "Permanent", color: "var(--mantine-color-violet-4)" },
  { id: "finished", label: "Finished", color: "var(--mantine-color-gray-5)" },
];

const accessOptions = [
  { id: "protected", label: "Passcode Protected" },
];

const sortOptions = [
  { value: "newest", label: "Newest First" },
  { value: "oldest", label: "Oldest First" },
  { value: "title-asc", label: "Title A–Z" },
  { value: "title-desc", label: "Title Z–A" },
  { value: "expiring", label: "Expiring Soon" },
];

const sortLabelMap: Record<string, string> = {
  newest: "Newest",
  oldest: "Oldest",
  "title-asc": "Title A–Z",
  "title-desc": "Title Z–A",
  expiring: "Expiring",
};

export const RoomsToolbar = ({
  searchQuery,
  setSearchQuery,
  sortOption,
  setSortOption,
  filterOption,
  setFilterOption,
  viewMode,
  setViewMode,
  onRefresh,
  isRefreshing,
}: {
  searchQuery: string;
  setSearchQuery: (val: string) => void;
  sortOption: string;
  setSortOption: (val: string) => void;
  filterOption: string;
  setFilterOption: (val: string) => void;
  viewMode: 'grid' | 'stack';
  setViewMode: (val: 'grid' | 'stack') => void;
  onRefresh?: () => void;
  isRefreshing?: boolean;
}) => {
  const [filterOpened, setFilterOpened] = useState(false);

  return (
    <div className={styles.toolbar}>
      <div className={styles.search}>
        <TextInput
          placeholder="Search by title or room code..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.currentTarget.value)}
          leftSection={<IconSearch size={15} color="var(--text-muted)" />}
          leftSectionWidth={32}
          rightSection={
            searchQuery ? (
              <ActionIcon
                size={18}
                variant="transparent"
                c="dimmed"
                onClick={() => setSearchQuery("")}
                aria-label="Clear search"
              >
                <IconX size={11} />
              </ActionIcon>
            ) : null
          }
          rightSectionWidth={28}
          size="xs"
          styles={{
            root: {
              width: '100%',
            },
            wrapper: {
              height: '44px',
              minHeight: '44px',
            },
            input: {
              background: 'var(--bg-surface)',
              borderColor: 'var(--border-subtle)',
              color: 'var(--text-primary)',
              height: '44px !important',
              minHeight: '44px !important',
              borderRadius: '9999px',
              fontSize: '14px',
              paddingLeft: '42px !important',
              paddingRight: searchQuery ? '32px !important' : '18px !important',
              boxShadow: 'var(--shadow-sm)',
            },
            section: {
              width: '40px',
            },
          }}
        />
      </div>

      <div className={styles.toolbarActions}>
        <Popover
          opened={filterOpened}
          onChange={setFilterOpened}
          position="bottom-start"
          shadow="lg"
          radius="md"
          width={290}
          withArrow
        >
          <Popover.Target>
            <Button
              variant={filterOption !== "all" ? "light" : "default"}
              color="violet"
              size="xs"
              radius="md"
              leftSection={<IconAdjustmentsHorizontal size={15} />}
              onClick={() => setFilterOpened((o) => !o)}
              styles={{
                root: {
                  height: '42px',
                  borderRadius: '9999px',
                  borderColor: filterOption !== "all" ? 'var(--color-violet)' : 'var(--border-subtle)',
                  backgroundColor: filterOption !== "all" ? 'var(--accent-primary-soft)' : 'var(--bg-surface)',
                  color: filterOption !== "all" ? 'var(--color-violet)' : 'var(--text-primary)',
                  fontWeight: 600,
                  fontSize: '13.5px',
                  padding: '0 16px',
                  boxShadow: 'var(--shadow-sm)',
                },
              }}
            >
              <Group gap={4} wrap="nowrap">
                <span>{filterOption === "all" ? "Filter" : `Filter: ${filterLabelMap[filterOption] || filterOption}`}</span>
                {filterOption !== "all" && (
                  <ActionIcon
                    size="xs"
                    variant="transparent"
                    color="violet"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFilterOption("all");
                    }}
                    aria-label="Clear filter"
                  >
                    <IconX size={11} />
                  </ActionIcon>
                )}
              </Group>
            </Button>
          </Popover.Target>
          <Popover.Dropdown className={styles.filterContainer}>
            <div className={styles.filterHeader}>
              <span className={styles.filterHeaderTitle}>Filter Rooms</span>
              {filterOption !== "all" && (
                <Button
                  variant="subtle"
                  color="violet"
                  size="xs"
                  p={0}
                  onClick={() => setFilterOption("all")}
                >
                  Reset
                </Button>
              )}
            </div>

            <div className={styles.filterGroupTitle}>Status</div>
            <div className={styles.filterOptionsGrid}>
              {statusOptions.map((opt) => {
                const isSelected = filterOption === opt.id;
                return (
                  <button
                    type="button"
                    key={opt.id}
                    aria-pressed={isSelected}
                    className={`${styles.filterChip} ${isSelected ? styles.filterChipActive : ""}`}
                    onClick={() => setFilterOption(opt.id)}
                  >
                    {opt.color && !isSelected && (
                      <span className={styles.statusDot} style={{ backgroundColor: opt.color }} />
                    )}
                    {isSelected && <IconCheck size={13} />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className={styles.filterGroupTitle}>Security</div>
            <div className={styles.filterOptionsGrid} style={{ marginBottom: 0 }}>
              {accessOptions.map((opt) => {
                const isSelected = filterOption === opt.id;
                return (
                  <button
                    type="button"
                    key={opt.id}
                    aria-pressed={isSelected}
                    className={`${styles.filterChip} ${isSelected ? styles.filterChipActive : ""}`}
                    onClick={() => setFilterOption(isSelected ? "all" : opt.id)}
                  >
                    <IconLock size={12} />
                    {isSelected && <IconCheck size={13} />}
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </Popover.Dropdown>
        </Popover>

        <div className={styles.sort}>
          <Menu shadow="md" radius="md" position="bottom-start" width={180}>
            <Menu.Target>
              <Button
                variant="default"
                size="xs"
                radius="md"
                leftSection={<IconArrowsSort size={15} />}
                rightSection={<IconChevronDown size={13} style={{ opacity: 0.6 }} />}
                styles={{
                  root: {
                    height: '42px',
                    borderRadius: '9999px',
                    borderColor: 'var(--border-subtle)',
                    backgroundColor: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    fontWeight: 600,
                    fontSize: '13.5px',
                    padding: '0 16px',
                    boxShadow: 'var(--shadow-sm)',
                  },
                }}
              >
                <span>{sortLabelMap[sortOption] || "Sort"}</span>
              </Button>
            </Menu.Target>
            <Menu.Dropdown>
              {sortOptions.map((opt) => (
                <Menu.Item
                  key={opt.value}
                  onClick={() => setSortOption(opt.value)}
                  rightSection={sortOption === opt.value ? <IconCheck size={14} color="var(--color-violet)" /> : null}
                  style={{
                    fontWeight: sortOption === opt.value ? 600 : 400,
                    color: sortOption === opt.value ? 'var(--color-violet)' : 'inherit',
                  }}
                >
                  {opt.label}
                </Menu.Item>
              ))}
            </Menu.Dropdown>
          </Menu>
        </div>

        <div className={styles.viewToggle}>
          <SegmentedControl
            value={viewMode}
            onChange={(val) => setViewMode(val as 'grid' | 'stack')}
            data={[
              {
                value: 'grid',
                label: (
                  <Center style={{ height: '100%' }}>
                    <IconLayoutGrid size={16} />
                  </Center>
                ),
              },
              {
                value: 'stack',
                label: (
                  <Center style={{ height: '100%' }}>
                    <IconList size={16} />
                  </Center>
                ),
              },
            ]}
            color="violet"
            size="sm"
            radius="xl"
            styles={{
              root: {
                height: '42px',
                display: 'inline-flex',
                alignItems: 'stretch',
                borderRadius: '9999px',
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                padding: '4px',
                boxShadow: 'var(--shadow-sm)',
              },
              control: {
                display: 'flex',
                alignItems: 'stretch',
              },
              label: {
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                height: '100%',
                padding: '0 11px',
              },
              indicator: {
                borderRadius: '9999px',
              },
            }}
          />
        </div>

        {onRefresh && (
          <Tooltip label="Refresh rooms" withArrow>
            <ActionIcon
              variant="default"
              size="md"
              radius="md"
              onClick={onRefresh}
              loading={isRefreshing}
              aria-label="Refresh rooms"
              styles={{
                root: {
                  height: '42px',
                  width: '42px',
                  borderRadius: '9999px',
                  backgroundColor: 'var(--bg-surface)',
                  borderColor: 'var(--border-subtle)',
                  color: 'var(--text-secondary)',
                  boxShadow: 'var(--shadow-sm)',
                },
              }}
            >
              <IconRefresh size={16} />
            </ActionIcon>
          </Tooltip>
        )}
      </div>
    </div>
  );
};
