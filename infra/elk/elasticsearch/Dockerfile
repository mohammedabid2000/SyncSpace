FROM docker.elastic.co/elasticsearch/elasticsearch:8.11.0

# Snapshot repository (path.repo in docker-compose.yml). Created in the image
# so the elasticsearch_snapshots volume mounted here starts owned by the
# elasticsearch user; a directory Docker creates itself would belong to root.
RUN mkdir /usr/share/elasticsearch/snapshots
