#!/bin/bash
# Version management script for Claude OAuth Proxy

set -e

VERSION_FILE="version.ts"
CURRENT_VERSION=$(grep 'export const VERSION' $VERSION_FILE | sed 's/.*"\(.*\)".*/\1/')

show_help() {
    echo "Usage: $0 [command] [options]"
    echo ""
    echo "Commands:"
    echo "  current              Show current version"
    echo "  bump [type]          Bump version (patch|minor|major|prerelease)"
    echo "  set <version>        Set specific version"
    echo "  tag                  Create and push git tag for current version"
    echo ""
    echo "Examples:"
    echo "  $0 current"
    echo "  $0 bump patch"
    echo "  $0 bump minor"
    echo "  $0 bump major" 
    echo "  $0 bump prerelease"
    echo "  $0 set 1.2.3"
    echo "  $0 tag"
}

bump_version() {
    local type=$1
    local current=$CURRENT_VERSION
    
    # Split version into parts
    IFS='.' read -r major minor patch_pre <<< "$current"
    
    # Handle prerelease versions
    if [[ $patch_pre == *-* ]]; then
        IFS='-' read -r patch pre <<< "$patch_pre"
        IFS='.' read -r pre_type pre_num <<< "$pre"
    else
        patch=$patch_pre
        pre=""
        pre_type=""
        pre_num=0
    fi
    
    # Calculate new version
    case $type in
        major)
            major=$((major + 1))
            minor=0
            patch=0
            pre=""
            ;;
        minor)
            minor=$((minor + 1))
            patch=0
            pre=""
            ;;
        patch)
            if [[ -n $pre ]]; then
                # Remove prerelease for patch
                pre=""
            else
                patch=$((patch + 1))
            fi
            ;;
        prerelease)
            if [[ -n $pre ]] && [[ $pre_type == "alpha" ]]; then
                # Increment prerelease number
                pre_num=$((pre_num + 1))
            else
                # New prerelease
                if [[ -z $pre ]]; then
                    patch=$((patch + 1))
                fi
                pre_type="alpha"
                pre_num=1
            fi
            pre="$pre_type.$pre_num"
            ;;
        *)
            echo "Error: Invalid bump type '$type'. Use: patch, minor, major, or prerelease"
            exit 1
            ;;
    esac
    
    # Build new version string
    if [[ -n $pre ]]; then
        new_version="$major.$minor.$patch-$pre"
    else
        new_version="$major.$minor.$patch"
    fi
    
    set_version "$new_version"
    echo "Bumped version from $current to $new_version"
}

set_version() {
    local new_version=$1
    
    # Validate semantic version format
    if ! [[ $new_version =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9]+(\.[0-9]+)?)?$ ]]; then
        echo "Error: Invalid version format '$new_version'. Use semantic versioning (e.g., 1.2.3 or 1.2.3-alpha.1)"
        exit 1
    fi
    
    # Update version file
    sed -i.bak "s/export const VERSION = \".*\"/export const VERSION = \"$new_version\"/" $VERSION_FILE
    rm -f "${VERSION_FILE}.bak"
    
    echo "Updated version to $new_version"
}

create_tag() {
    local version=$CURRENT_VERSION
    local tag_name="v$version"
    
    echo "Creating tag $tag_name..."
    
    # Check if tag already exists
    if git tag -l | grep -q "^$tag_name$"; then
        echo "Error: Tag $tag_name already exists"
        exit 1
    fi
    
    # Create and push tag
    git tag -a "$tag_name" -m "Release $tag_name"
    git push origin "$tag_name"
    
    echo "Created and pushed tag $tag_name"
}

case "${1:-help}" in
    current)
        echo "$CURRENT_VERSION"
        ;;
    bump)
        if [[ -z $2 ]]; then
            echo "Error: Bump type required (patch|minor|major|prerelease)"
            exit 1
        fi
        bump_version "$2"
        ;;
    set)
        if [[ -z $2 ]]; then
            echo "Error: Version required"
            exit 1
        fi
        set_version "$2"
        ;;
    tag)
        create_tag
        ;;
    help|--help|-h)
        show_help
        ;;
    *)
        echo "Error: Unknown command '$1'"
        echo ""
        show_help
        exit 1
        ;;
esac